(() => {
  'use strict';

  const API_DATA_URL = 'api/usage/data';
  const API_REFRESH_URL = 'api/usage/refresh';
  const API_HEADER_NAME = 'X-Agent-Desk';
  const API_HEADER_VALUE = 'local';
  const THEME_STORAGE_KEY = 'agent-desk:usage-theme';
  const THEMES = new Set(['dark', 'light', 'pine', 'night', 'gold', 'sand']);
  const POLL_INTERVAL_MS = 1200;

  const VIEW_TITLES = {
    overview: '每日明细',
    models: '模型明细',
    projects: '项目明细',
    sessions: '会话明细'
  };

  const DEFAULT_SORT = {
    overview: { key: 'date', dir: 'desc' },
    models: { key: 'cost', dir: 'desc' },
    projects: { key: 'cost', dir: 'desc' },
    sessions: { key: 'cost', dir: 'desc' }
  };

  const state = {
    boundRoot: null,
    dom: null,
    resizeObserver: null,
    rafChartId: 0,
    pollTimerId: 0,
    pollAttempts: 0,
    requestId: 0,

    hasLoadedOnce: false,
    loading: false,
    refreshing: false,
    errorMessage: '',
    bannerDismissed: false,

    scannedAt: '',
    progress: { running: false, error: null },
    rows: [],
    sourcesMeta: null,
    pricing: null,
    titles: Object.create(null),

    view: 'overview',
    source: readPreference('desk-source', ['codex','agy','workbuddy'], 'all'),
    ledger: Object.create(null),
    origin: 'all',
    connections: {},
    dateStart: '',
    dateEnd: '',
    datePreset: '30',
    modelFilter: '',
    projectFilter: '',
    search: '',
    metric: 'tokens',
    theme: 'dark',
    sortByView: {
      overview: { key: 'date', dir: 'desc' },
      models: { key: 'cost', dir: 'desc' },
      projects: { key: 'cost', dir: 'desc' },
      sessions: { key: 'cost', dir: 'desc' }
    },

    filteredRows: [],
    dailySeries: [],
    tableRecords: [],
    chartPoints: [],
    hoveredIndex: -1,

    modalOpen: false,
    modalTriggerEl: null,
    modalContext: null
  };

  /* ========================================================================
     工具函数（安全 DOM / 格式化 / 数值防护）
     ======================================================================== */

  function safeNumber(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }

  function safeString(v, fallback) {
    if (typeof v === 'string') {
      const trimmed = v.trim();
      return trimmed || (fallback || '');
    }
    if (v === null || v === undefined) {
      return fallback || '';
    }
    return String(v);
  }

  function hasOwn(obj, key) {
    return Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined && text !== null) {
      node.textContent = String(text);
    }
    return node;
  }

  function formatCompactInt(n) {
    const num = safeNumber(n);
    const abs = Math.abs(num);
    if (abs >= 1e9) {
      return (num / 1e9).toFixed(abs >= 1e10 ? 1 : 2) + 'B';
    }
    if (abs >= 1e6) {
      return (num / 1e6).toFixed(abs >= 1e8 ? 1 : 2) + 'M';
    }
    if (abs >= 1e4) {
      return (num / 1e3).toFixed(abs >= 1e5 ? 1 : 2) + 'K';
    }
    return Math.round(num).toLocaleString('en-US');
  }

  function formatFullInt(n) {
    return Math.round(safeNumber(n)).toLocaleString('en-US');
  }

  function formatUsd(amount, compact) {
    const num = safeNumber(amount);
    if (num === 0) {
      return '$0.00';
    }
    const abs = Math.abs(num);
    const sign = num < 0 ? '-' : '';
    if (compact && abs >= 1000) {
      return sign + '$' + (abs / 1000).toFixed(2) + 'K';
    }
    if (abs < .0001) return sign + '<$0.0001';
    if (abs < 0.01) {
      return sign + '$' + abs.toFixed(4);
    }
    if (abs < 1) {
      return sign + '$' + abs.toFixed(3);
    }
    return sign + '$' + abs.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function formatPercent(ratio) {
    const r = safeNumber(ratio);
    if (r <= 0) {
      return '0%';
    }
    const pct = r * 100;
    if (pct < 0.1) {
      return '<0.1%';
    }
    return pct.toFixed(pct >= 99.95 ? 0 : 1) + '%';
  }

  function formatSourceLabel(src) {
    if (src === 'codex') {
      return 'Codex';
    }
    if (src === 'agy') {
      return 'Antigravity';
    }
    if(src==='workbuddy')return 'WorkBuddy';
    return src || '未知';
  }

  function formatScannedAt(raw) {
    if (!raw) {
      return '尚未同步';
    }
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) {
      return '最近扫描：' + String(raw);
    }
    const pad = (x) => String(x).padStart(2, '0');
    const stamp =
      d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
    return '同步于 ' + stamp;
  }

  function shortenId(id) {
    const s = safeString(id, '');
    if (s.length <= 18) {
      return s;
    }
    return s.slice(0, 8) + '…' + s.slice(-6);
  }

  function isWorkspaceVisible() {
    const ws = document.getElementById('usage-workspace');
    if (!ws) {
      return false;
    }
    const rect = ws.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function readPreference(key, allowed, fallback) {
    try {
      const saved = window.localStorage.getItem(key);
      if (allowed.includes(saved)) return saved;
    } catch (error) {
      console.warn('无法读取用量偏好', error.name);
    }
    return fallback;
  }

  function savePreference(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (error) {
      console.warn('无法保存用量偏好', error.name);
    }
  }

  const readSavedTheme = () => readPreference(THEME_STORAGE_KEY, [...THEMES],
    document.documentElement.dataset.deskScheme === 'light' ? 'light' : 'dark');
  const saveTheme = theme => savePreference(THEME_STORAGE_KEY, theme);
  const localDay = day => [day.getFullYear(), String(day.getMonth()+1).padStart(2,'0'), String(day.getDate()).padStart(2,'0')].join('-');
  const runStatus = status => ({
    done:'已完成', failed:'失败', stopped:'已中止', rejected:'已拒绝', running:'执行中', queued:'排队中', blocked:'受阻'
  })[status] || '状态未知';
  function ownership(row) {
    const key = row.sessionId;
    if (!key || !hasOwn(state.ledger,key)) return { label:'原客户端或无法归属' };
    const entry = state.ledger[key];
    if (!entry?.task) return { ambiguous:true, label:'会话关联多次，无法唯一归属' };
    return { entry, label:'协作台 · ' + (entry.role || '阶段未知') + ' · ' + runStatus(entry.status) };
  }

  /* ========================================================================
     数据规范化与成本细分解析
     ======================================================================== */

  function parseRowCharges(raw) {
    if (!raw || typeof raw !== 'object') {
      return null;
    }
    if (Array.isArray(raw)) {
      if (raw.length >= 4) {
        return {
          fresh: safeNumber(raw[0]),
          cacheRead: safeNumber(raw[1]),
          cacheWrite: safeNumber(raw[2]),
          output: safeNumber(raw[3]),
          reasoning: raw.length >= 5 ? safeNumber(raw[4]) : 0
        };
      }
      return null;
    }
    const fresh = safeNumber(raw.fresh ?? raw.input ?? raw.freshInput ?? raw.fresh_input);
    const cacheRead = safeNumber(raw.cacheRead ?? raw.cache_read ?? raw.cachedInput ?? raw.cached_input);
    const cacheWrite = safeNumber(raw.cacheWrite ?? raw.cache_write ?? raw.cacheCreation ?? raw.cache_creation);
    const output = safeNumber(raw.output ?? raw.completion);
    const reasoning = safeNumber(raw.reasoning ?? raw.thinking);
    if (fresh === 0 && cacheRead === 0 && cacheWrite === 0 && output === 0 && reasoning === 0) {
      return null;
    }
    return { fresh, cacheRead, cacheWrite, output, reasoning };
  }

  function priceCharges(parts, pricing) {
    if (!Array.isArray(parts) || !parts.length || !Array.isArray(pricing?.plans)) return null;
    const result = { fresh: 0, cacheRead: 0, cacheWrite: 0, output: 0, missing:[0,0,0,0] };
    if (!parts.every(part => Array.isArray(part) && part.length >= 5)) return null;
    for (const [index, ...counts] of parts) {
      const rates = pricing.plans[index]?.rates;
      ['fresh', 'cacheRead', 'cacheWrite', 'output'].forEach((key, part) => {
        if (Number.isFinite(rates?.[part])) result[key] += safeNumber(counts[part]) * rates[part] / 1e6;
        else result.missing[part] += safeNumber(counts[part]);
      });
    }
    return result;
  }

  function normalizeRows(rawRows, pricing) {
    if (!Array.isArray(rawRows)) {
      return [];
    }
    const out = [];
    for (let i = 0; i < rawRows.length; i += 1) {
      const r = rawRows[i];
      if (!Array.isArray(r) || r.length < 11) {
        continue;
      }
      const date = safeString(r[0], '');
      const source = safeString(r[1], '').toLowerCase();
      const model = safeString(r[2], '未知模型');
      const project = safeString(r[3], '未归类项目');
      const rawId = safeString(r[4], '');
      const sessionId = !rawId || rawId.startsWith(source+':') ? rawId : source+':'+rawId;
      const fresh = Math.max(0, safeNumber(r[5]));
      const cacheRead = Math.max(0, safeNumber(r[6]));
      const cacheWrite = Math.max(0, safeNumber(r[7]));
      const output = Math.max(0, safeNumber(r[8]));
      const reasoning = Math.min(output, Math.max(0, safeNumber(r[9])));
      const cost = Math.max(0, safeNumber(r[10]));
      const unpricedRaw = r[11];
      const calls = Math.max(0, safeNumber(r[12]));
      const approxRaw = r[13];
      const approximate = typeof approxRaw === 'boolean' ? approxRaw : safeNumber(approxRaw) > 0;
      const charges = r.length > 14 ? priceCharges(r[14], pricing) ?? parseRowCharges(r[14]) : null;
      const rawChargesCount = r.length > 14 && typeof r[14] === 'number' ? safeNumber(r[14]) : 0;

      // 协议规定：output(8) 已含 reasoning(9)，总 Token = 5 + 6 + 7 + 8
      const totalTokens = fresh + cacheRead + cacheWrite + output;
      const unpricedCount = unpricedRaw === true ? totalTokens : Math.min(totalTokens,Math.max(0,safeNumber(unpricedRaw)));

      out.push({
        date,
        source,
        model,
        project,
        sessionId,credits:Number.isFinite(r[15]) ? r[15] : null,
        fresh,
        cacheRead,
        cacheWrite,
        output,
        reasoning,
        totalTokens,
        cost,
        unpricedCount,
        calls,
        approximate,
        charges,
        priceParts: Array.isArray(r[14]) ? r[14].filter(part=>Array.isArray(part)&&part.length>=5) : [],
        rawChargesCount
      });
    }
    return out;
  }

  function lookupModelPricing(model, source) {
    const pricing = state.pricing;
    if (!pricing || typeof pricing !== 'object') {
      return null;
    }
    const candidates = [
      source ? source + ':' + model : '',
      source ? source + '/' + model : '',
      model
    ];
    for (let i = 0; i < candidates.length; i += 1) {
      const key = candidates[i];
      if (key && hasOwn(pricing, key) && pricing[key] && typeof pricing[key] === 'object') {
        return normalizePricingEntry(pricing[key]);
      }
    }
    return null;
  }

  function normalizePricingEntry(entry) {
    const toPerMillion = (val) => {
      const n = safeNumber(val);
      if (n <= 0) {
        return 0;
      }
      // 兼容 per-token 单价（通常 < 0.001）和 per-1M 单价
      return n < 0.001 ? n * 1e6 : n;
    };
    const fresh = toPerMillion(entry.fresh ?? entry.input ?? entry.inputPerMillion ?? entry.input_per_million);
    const cacheRead = toPerMillion(entry.cacheRead ?? entry.cache_read ?? entry.cachedInput ?? entry.cached_input ?? entry.cacheReadPerMillion);
    const cacheWrite = toPerMillion(entry.cacheWrite ?? entry.cache_write ?? entry.cacheCreation ?? entry.cache_creation ?? entry.cacheWritePerMillion);
    const output = toPerMillion(entry.output ?? entry.outputPerMillion ?? entry.output_per_million);
    if (fresh === 0 && cacheRead === 0 && cacheWrite === 0 && output === 0) {
      return null;
    }
    return { fresh, cacheRead, cacheWrite, output };
  }

  function estimateRowChargeSplit(row) {
    if (row.charges) {
      return {
        exact: true,
        fresh: row.charges.fresh,
        cacheRead: row.charges.cacheRead,
        cacheWrite: row.charges.cacheWrite,
        output: row.charges.output
      };
    }
    const p = lookupModelPricing(row.model, row.source);
    if (!p) {
      return null;
    }
    const cFresh = (row.fresh / 1e6) * p.fresh;
    const cRead = (row.cacheRead / 1e6) * p.cacheRead;
    const cWrite = (row.cacheWrite / 1e6) * p.cacheWrite;
    const cOut = (row.output / 1e6) * p.output;
    const sum = cFresh + cRead + cWrite + cOut;
    if (sum <= 0) {
      return null;
    }
    const scale = row.cost > 0 ? row.cost / sum : 1;
    return {
      exact: false,
      fresh: cFresh * scale,
      cacheRead: cRead * scale,
      cacheWrite: cWrite * scale,
      output: cOut * scale
    };
  }

  /* ========================================================================
     聚合计算
     ======================================================================== */

  function summarizeRows(rows) {
    const acc = {
      fresh: 0,
      cacheRead: 0,
      cacheWrite: 0,
      output: 0,
      reasoning: 0,
      totalTokens: 0,
      cost: 0,
      calls: 0,
      unpricedCount: 0,
      approximateCount: 0,
      days: new Set(),
      models: new Set(),
      projects: new Set(),
      sessions: new Set(),
      sources: new Set(),
      chargeFresh: 0,
      chargeCacheRead: 0,
      chargeCacheWrite: 0,
      chargeOutput: 0,
      missingCharges: [0,0,0,0],
      hasChargeBreakdown: false,
      chargeExact: true
    };

    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      acc.fresh += r.fresh;
      acc.cacheRead += r.cacheRead;
      acc.cacheWrite += r.cacheWrite;
      acc.output += r.output;
      acc.reasoning += r.reasoning;
      acc.totalTokens += r.totalTokens;
      acc.cost += r.cost;
      acc.calls += r.calls;
      acc.unpricedCount += r.unpricedCount;
      if (r.approximate) {
        acc.approximateCount += 1;
      }
      if (r.date) {
        acc.days.add(r.date);
      }
      if (r.model) {
        acc.models.add(r.source+':'+r.model);
      }
      if (r.project) {
        acc.projects.add(r.source+':'+r.project);
      }
      if (r.sessionId) {
        acc.sessions.add(r.sessionId);
      }
      if (r.source) {
        acc.sources.add(r.source);
      }

      const split = estimateRowChargeSplit(r);
      if (r.unpricedCount) {
        const missing = r.charges?.missing || (r.unpricedCount >= r.totalTokens
          ? [r.fresh, r.cacheRead, r.cacheWrite, r.output] : null);
        if (missing) missing.forEach((value, index) => { acc.missingCharges[index] += value; });
        else acc.chargeExact = false;
      }
      if (split) {
        acc.hasChargeBreakdown = true;
        if (!split.exact) {
          acc.chargeExact = false;
        }
        acc.chargeFresh += split.fresh;
        acc.chargeCacheRead += split.cacheRead;
        acc.chargeCacheWrite += split.cacheWrite;
        acc.chargeOutput += split.output;
      } else if (r.cost > 0) {
        acc.chargeExact = false;
      }
    }

    const inputTokens = acc.fresh + acc.cacheRead + acc.cacheWrite;
    acc.cacheRate = inputTokens > 0 ? acc.cacheRead / inputTokens : 0;
    acc.reasoningRate = acc.output > 0 ? acc.reasoning / acc.output : 0;
    acc.avgTokensPerCall = acc.calls > 0 ? acc.totalTokens / acc.calls : 0;
    const priced = acc.totalTokens - acc.unpricedCount;
    acc.avgCostPerCall = !acc.unpricedCount && acc.calls > 0 ? acc.cost / acc.calls : null;
    acc.blendedPerMillion = priced > 0 ? (acc.cost / priced) * 1e6 : null;
    return acc;
  }

  const meterLanes={desk:'协作台任务',parallel:'并行与追改',failed:'失败或中止',multi:'同角色多会话',ambiguous:'归属冲突'};
  // Group by actual sessions, never by a count of text rows or by prompt similarity.
  function groupOwnership(rows){
    const groups=Object.fromEntries(Object.keys(meterLanes).map(key=>[key,{tasks:new Set(),sessions:new Set(),total:0}]));
    const first=new Map(),multiple=new Set();
    const add=(group,r,task)=>{
      group.total+=r.totalTokens;
      if(task)group.tasks.add(task);
      if(r.sessionId)group.sessions.add(r.sessionId);
    };
    for(const r of rows){
      const {entry,ambiguous}=ownership(r);
      if(ambiguous)add(groups.ambiguous,r);
      if(!entry)continue;
      add(groups.desk,r,entry.task);
      if(['failed','stopped','rejected'].includes(entry.status))add(groups.failed,r,entry.task);
      if(['并行开发','单模块追改'].includes(entry.role))add(groups.parallel,r,entry.task);
      if(!entry.role||!r.sessionId)continue;
      const key=JSON.stringify([entry.task,r.source,entry.role]);
      if(!first.has(key))first.set(key,r.sessionId);
      else if(first.get(key)!==r.sessionId){multiple.add(r.sessionId);multiple.add(first.get(key))}
    }
    if(multiple.size)for(const r of rows)if(multiple.has(r.sessionId))add(groups.multi,r,ownership(r).entry.task);
    return groups;
  }
  function applyGlobalFilters() {
    const {source,origin:o,dateStart:start,dateEnd:end,modelFilter,projectFilter}=state;
    const scope=state.rows.filter(r=>(source==='all'||r.source===source)&&(!modelFilter||r.model===modelFilter)&&
      (!projectFilter||r.project===projectFilter)&&(!start||!r.date||r.date>=start)&&(!end||!r.date||r.date<=end));
    const groups=state.meterGroups=groupOwnership(scope);
    const out=o==='all'?scope:scope.filter(r=>{
      if(hasOwn(groups,o))return groups[o].sessions.has(r.sessionId);
      const {entry}=ownership(r);
      return o.startsWith('job:')?entry?.task===o.slice(4):o==='unknown'?!entry:
        o==='恢复'?['恢复','复查','返修'].includes(entry?.role):entry?.role===o;
    });
    state.filteredRows=out;
    state.dailySeries=buildDailySeries(out);
    state.tableRecords=buildTableRecords(out,state.view);
  }

  function buildDailySeries(rows) {
    const byDate = new Map();
    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      if (!r.date) {
        continue;
      }
      let bucket = byDate.get(r.date);
      if (!bucket) {
        bucket = {
          date: r.date,
          fresh: 0,
          cacheRead: 0,
          cacheWrite: 0,
          output: 0,
          reasoning: 0,
          totalTokens: 0,
          cost: 0,
          unpricedCount: 0,
          calls: 0
        };
        byDate.set(r.date, bucket);
      }
      bucket.fresh += r.fresh;
      bucket.cacheRead += r.cacheRead;
      bucket.cacheWrite += r.cacheWrite;
      bucket.output += r.output;
      bucket.reasoning += r.reasoning;
      bucket.totalTokens += r.totalTokens;
      bucket.cost += r.cost;
      bucket.unpricedCount += r.unpricedCount;
      bucket.calls += r.calls;
    }

    const dates = Array.from(byDate.keys()).sort();
    if (dates.length === 0) {
      return [];
    }

    // 较长区间按周一汇总，补齐没有用量的自然周。
    const firstUtc = Date.parse(dates[0] + 'T00:00:00Z');
    const lastUtc = Date.parse(dates.at(-1) + 'T00:00:00Z');
    const dayMs = 86400000;
    if (lastUtc - firstUtc > 45 * dayMs) {
      const monday = (value) => value - ((new Date(value).getUTCDay() + 6) % 7) * dayMs;
      const groups = new Map();
      const fields = ['fresh', 'cacheRead', 'cacheWrite', 'output', 'reasoning', 'totalTokens', 'cost', 'unpricedCount', 'calls'];
      for (let week = monday(firstUtc); week <= lastUtc; week += 7 * dayMs) {
        const point = { date: new Date(week).toISOString().slice(0, 10), weekly: true };
        for (const field of fields) point[field] = 0;
        groups.set(week, point);
      }
      for (const day of byDate.values()) {
        const week = groups.get(monday(Date.parse(day.date + 'T00:00:00Z')));
        for (const field of fields) week[field] += day[field];
      }
      return Array.from(groups.values());
    }

    // 补齐连续自然日，确保趋势斜率真实。
    const spanDays = (lastUtc - firstUtc) / dayMs;
    if (!Number.isNaN(spanDays) && spanDays > 0 && spanDays <= 45) {
      const filled = [];
      for (let d = 0; d <= spanDays; d += 1) {
        const key = new Date(firstUtc + d * dayMs).toISOString().slice(0,10);
        filled.push(byDate.get(key) || {
          date: key,
          fresh: 0,
          cacheRead: 0,
          cacheWrite: 0,
          output: 0,
          reasoning: 0,
          totalTokens: 0,
          cost: 0,
          unpricedCount: 0,
          calls: 0
        });
      }
      return filled;
    }

    return dates.map((d) => byDate.get(d));
  }

  function createBucket(key, label, subLabel) {
    return {
      key,
      label,
      subLabel: subLabel || '',
      date: '',
      firstDate: '',
      lastDate: '',
      sources: new Set(),
      models: new Map(),
      projects: new Set(),
      sessions: new Set(),
      fresh: 0,
      cacheRead: 0,
      cacheWrite: 0,
      output: 0,
      reasoning: 0,
      totalTokens: 0,
      cost: 0,
      calls: 0,
      unpricedCount: 0,
      approximate: false,
      rows: []
    };
  }

  function accumulateBucket(b, r) {
    b.fresh += r.fresh;
    b.cacheRead += r.cacheRead;
    b.cacheWrite += r.cacheWrite;
    b.output += r.output;
    b.reasoning += r.reasoning;
    b.totalTokens += r.totalTokens;
    b.cost += r.cost;
    b.calls += r.calls;
    b.unpricedCount += r.unpricedCount;
    if (r.approximate) {
      b.approximate = true;
    }
    if (r.source) {
      b.sources.add(r.source);
    }
    if (r.model) {
      const key = r.source + ':' + r.model;
      b.models.set(key, {name:r.model, tokens:(b.models.get(key)?.tokens ?? 0) + r.totalTokens});
    }
    if (r.project) {
      b.projects.add(r.project);
    }
    if (r.sessionId) {
      b.sessions.add(r.sessionId);
    }
    if (r.date) {
      if (!b.firstDate || r.date < b.firstDate) {
        b.firstDate = r.date;
      }
      if (!b.lastDate || r.date > b.lastDate) {
        b.lastDate = r.date;
      }
    }
    b.rows.push(r);
  }

  function finalizeBucket(b) {
    const input = b.fresh + b.cacheRead + b.cacheWrite;
    b.cacheRate = input > 0 ? b.cacheRead / input : 0;
    b.sourcesList = Array.from(b.sources).sort();
    b.sessionCount = b.sessions.size;
    b.modelCount = b.models.size;
    b.projectCount = b.projects.size;

    let topModel = '';
    let topModelTokens = -1;
    b.models.forEach(({tokens:tok, name}) => {
      if (tok > topModelTokens) {
        topModelTokens = tok;
        topModel = name;
      }
    });
    b.topModel = topModel || '—';
    b.primaryProject = b.projects.size === 1
      ? Array.from(b.projects)[0]
      : (b.projects.size > 1 ? b.projects.size + ' 个项目' : '—');
    b.dateRange = b.firstDate === b.lastDate
      ? (b.firstDate || '—')
      : (b.firstDate + ' ~ ' + b.lastDate);
    return b;
  }

  function buildTableRecords(rows, view, search = state.search) {
    const map = new Map();

    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      let key;
      let label;
      let subLabel = '';

      if (view === 'overview') {
        key = r.date || '未知日期';
        label = key;
      } else if (view === 'models') {
        key = r.source+':'+r.model;
        label = r.model;
      } else if (view === 'projects') {
        key = r.source+':'+r.project;
        label = r.project;
      } else {
        key = r.sessionId || ('anon:' + r.source + ':' + r.date + ':' + i);
        const title = r.sessionId && hasOwn(state.titles, r.sessionId) ? safeString(state.titles[r.sessionId], '') : '';
        label = title || (r.sessionId ? shortenId(r.sessionId) : '未命名会话');
        subLabel = ownership(r).label + (title ? ' · ' + shortenId(r.sessionId) : '');
      }

      let bucket = map.get(key);
      if (!bucket) {
        bucket = createBucket(key, label, subLabel);
        if (view === 'overview') {
          bucket.date = key;
        }
        map.set(key, bucket);
      }
      accumulateBucket(bucket, r);
    }

    const records = [];
    map.forEach((b) => records.push(finalizeBucket(b)));

    // 视图内搜索过滤
    const q = search.trim().toLowerCase();
    let list = records;
    if (q) {
      list = records.filter((rec) => {
        if (rec.label.toLowerCase().includes(q)) {
          return true;
        }
        if (rec.key.toLowerCase().includes(q)) {
          return true;
        }
        if (rec.subLabel && rec.subLabel.toLowerCase().includes(q)) {
          return true;
        }
        if (rec.topModel && rec.topModel.toLowerCase().includes(q)) {
          return true;
        }
        if (rec.primaryProject && rec.primaryProject.toLowerCase().includes(q)) {
          return true;
        }
        for (let i = 0; i < rec.sourcesList.length; i += 1) {
          const s = rec.sourcesList[i];
          if (s.includes(q) || formatSourceLabel(s).toLowerCase().includes(q)) {
            return true;
          }
        }
        for (const m of rec.models.keys()) {
          if (m.toLowerCase().includes(q)) {
            return true;
          }
        }
        for (const p of rec.projects.values()) {
          if (p.toLowerCase().includes(q)) {
            return true;
          }
        }
        return false;
      });
    }

    // 排序
    const sortCfg = state.sortByView[view] || DEFAULT_SORT[view];
    const dir = sortCfg.dir === 'asc' ? 1 : -1;
    const sortKey = sortCfg.key;

    list.sort((a, b) => {
      let va = a[sortKey];
      let vb = b[sortKey];
      if (sortKey === 'date') {
        va = a.lastDate || a.date || '';
        vb = b.lastDate || b.date || '';
      } else if (sortKey === 'label') {
        va = a.label;
        vb = b.label;
      }
      if (typeof va === 'string' || typeof vb === 'string') {
        const cmp = String(va || '').localeCompare(String(vb || ''), 'zh-Hans-CN');
        return cmp !== 0 ? cmp * dir : (b.cost - a.cost);
      }
      const diff = safeNumber(va) - safeNumber(vb);
      return diff !== 0 ? diff * dir : (b.totalTokens - a.totalTokens);
    });

    return list;
  }

  /* ========================================================================
     DOM 绑定与事件注册
     ======================================================================== */

  function bindDom() {
    const workspace = document.getElementById('usage-workspace');
    if (!workspace) {
      return null;
    }
    const root = workspace.querySelector('[data-usage-root]');
    if (!root) {
      return null;
    }
    if (state.boundRoot === root && state.dom) {
      return state.dom;
    }

    const q = (sel) => root.querySelector(sel);
    const qa = (sel) => Array.from(root.querySelectorAll(sel));

    const dom = {
      workspace,
      root,
      viewTabs: qa('[data-usage-view]'),
      sourceButtons: qa('[data-usage-source]'),
      dateStart: q('[data-usage-start]'),
      dateEnd: q('[data-usage-end]'),
      datePreset: q('[data-date-preset]'),
      modelFilter: q('[data-model-filter]'),
      projectFilter: q('[data-project-filter]'),
      dateClear: q('[data-usage-clear-dates]'),
      openCostBtn: q('[data-usage-open-cost]'),
      exportCsvBtn: q('[data-usage-export-csv]'),
      themeBtn: q('[data-usage-theme-toggle]'),
      refreshBtn: q('[data-usage-refresh]'),

      banner: q('[data-usage-banner]'),
      bannerText: q('[data-usage-banner-text]'),
      bannerRetry: q('[data-usage-banner-retry]'),
      bannerClose: q('[data-usage-banner-close]'),

      loadingPanel: q('[data-usage-loading-panel]'),
      emptyPanel: q('[data-usage-empty-panel]'),
      emptyTitle: q('[data-usage-empty-title]'),
      emptyDesc: q('[data-usage-empty-desc]'),
      emptyPrimary: q('[data-usage-empty-primary]'),
      emptyReset: q('[data-usage-empty-reset]'),
      contentPanel: q('[data-usage-content]'),

      kpiTokens: q('[data-kpi-tokens]'),
      kpiTokensSub: q('[data-kpi-tokens-sub]'),
      kpiTokenTag: q('[data-kpi-token-tag]'),
      kpiCostCard: q('[data-usage-kpi-cost]'),
      kpiCost: q('[data-kpi-cost]'),
      kpiCostSub: q('[data-kpi-cost-sub]'),
      kpiCostTag: q('[data-kpi-cost-tag]'),
      kpiCalls: q('[data-kpi-calls]'),
      kpiCallsSub: q('[data-kpi-calls-sub]'),
      kpiCallsTag: q('[data-kpi-calls-tag]'),
      kpiFourthLabel: q('[data-kpi-fourth-label]'),
      kpiFourthTag: q('[data-kpi-fourth-tag]'),
      kpiFourth: q('[data-kpi-fourth]'),
      kpiFourthSub: q('[data-kpi-fourth-sub]'),

      trendRangeLabel: q('[data-trend-range-label]'),
      metricButtons: qa('[data-trend-metric]'),
      canvasWrap: q('[data-trend-canvas-wrap]'),
      canvas: q('[data-trend-canvas]'),
      tooltip: q('[data-trend-tooltip]'),

      breakdownTitle: q('[data-breakdown-title]'),
      breakdownMeta: q('[data-breakdown-meta]'),
      tokenStackBar: q('[data-token-stack-bar]'),
      tokenLegend: q('[data-token-legend]'),
      sideListTitle: q('[data-side-list-title]'),
      sideListMeta: q('[data-side-list-meta]'),
      sideRankList: q('[data-side-rank-list]'),

      tableTitle: q('[data-table-title]'),
      tableCount: q('[data-table-count]'),
      searchInput: q('[data-usage-search]'),
      searchClear: q('[data-usage-search-clear]'),
      thead: q('[data-usage-thead]'),
      tbody: q('[data-usage-tbody]'),
      tableEmpty: q('[data-table-empty]'),
      tableClearSearch: q('[data-table-clear-search]'),
      scannedMeta: q('[data-usage-scanned-meta]'),

      modalBackdrop: q('[data-cost-modal]'),
      modalDialog: q('[data-cost-dialog]'),
      modalClose: q('[data-modal-close]'),
      modalTitle: q('[data-modal-title]'),
      modalSubtitle: q('[data-modal-subtitle]'),
      modalSummary: q('[data-modal-summary]'),
      modalPricingNote: q('[data-modal-pricing-note]'),
      modalChargeList: q('[data-modal-charge-list]'),
      modalSplitSection: q('[data-modal-split-section]'),
      modalSplitTitle: q('[data-modal-split-title]'),
      modalSplitNote: q('[data-modal-split-note]'),
      modalSplitList: q('[data-modal-split-list]'),
      modalSourcesSection: q('[data-modal-sources-section]'),
      modalSources: q('[data-modal-sources]')
    };

    state.boundRoot = root;
    state.dom = dom;
    applyTheme(readSavedTheme(), false);
    attachDomEvents(dom);
    setupResizeObserver(dom);
    return dom;
  }

  function setupRovingKeyNav(buttons, onSelect) {
    buttons.forEach((btn, idx) => {
      btn.addEventListener('keydown', (ev) => {
        let next = -1;
        if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') {
          next = (idx + 1) % buttons.length;
        } else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') {
          next = (idx - 1 + buttons.length) % buttons.length;
        } else if (ev.key === 'Home') {
          next = 0;
        } else if (ev.key === 'End') {
          next = buttons.length - 1;
        }
        if (next >= 0) {
          ev.preventDefault();
          buttons[next].focus();
          onSelect(buttons[next]);
        }
      });
    });
  }

  function attachDomEvents(dom) {
    // 视图切换
    const selectViewBtn = (btn) => {
      const view = btn.getAttribute('data-usage-view');
      if (view && view !== state.view) {
        state.view = view;
        renderAll();
      }
    };
    dom.viewTabs.forEach((btn) => btn.addEventListener('click', () => selectViewBtn(btn)));
    setupRovingKeyNav(dom.viewTabs, selectViewBtn);

    // 来源切换
    document.getElementById('origin').onchange=e=>{state.origin=e.target.value;renderAll()};
    const more=document.getElementById('meter-more');
    more.addEventListener('click',()=>meterFilters(more.getAttribute('aria-expanded')!=='true'));
    document.getElementById('meter-attribution').addEventListener('click',event=>{
      const button=event.target.closest('[data-meter-filter]');
      if(!button||button.disabled)return;
      const key=button.dataset.meterFilter;
      state.origin=document.getElementById('origin').value=key===state.origin?'all':key;
      renderAll();
      if(key!=='all')dom.thead.closest('.usage-table-panel').scrollIntoView({block:'nearest'});
    });
    const selectSourceBtn = (btn) => {
      const src = btn.getAttribute('data-usage-source');
      if (src && src !== state.source) {
        state.source = src;savePreference('desk-source',src);
        renderAll();
      }
    };
    dom.sourceButtons.forEach((btn) => btn.addEventListener('click', () => selectSourceBtn(btn)));
    setupRovingKeyNav(dom.sourceButtons, selectSourceBtn);

    // 日期区间
    const onDateChange = () => {
      state.datePreset = dom.datePreset.value = 'custom';
      let start = dom.dateStart.value || '';
      let end = dom.dateEnd.value || '';
      if (start && end && start > end) {
        const tmp = start;
        start = end;
        end = tmp;
        dom.dateStart.value = start;
        dom.dateEnd.value = end;
      }
      state.dateStart = start;
      state.dateEnd = end;
      dom.dateClear.hidden = !(start || end);
      renderAll();
    };
    dom.dateStart.addEventListener('change', onDateChange);
    dom.dateEnd.addEventListener('change', onDateChange);
    dom.datePreset.addEventListener('change', () => {
      state.datePreset=dom.datePreset.value;
      if(state.datePreset==='custom'){meterFilters(true);dom.dateStart.focus()}
      fillDatePreset();renderAll();
    });
    dom.modelFilter.addEventListener('change', () => { state.modelFilter = dom.modelFilter.value; renderAll(); });
    dom.projectFilter.addEventListener('change', () => { state.projectFilter = dom.projectFilter.value; renderAll(); });
    dom.root.querySelector('[data-filter-reset]').addEventListener('click', resetFilters);
    dom.dateClear.addEventListener('click', () => {
      state.datePreset = dom.datePreset.value = 'all';
      state.dateStart = '';
      state.dateEnd = '';
      dom.dateStart.value = '';
      dom.dateEnd.value = '';
      dom.dateClear.hidden = true;
      renderAll();
    });

    // 趋势指标切换
    const selectMetricBtn = (btn) => {
      const metric = btn.getAttribute('data-trend-metric');
      if (metric && metric !== state.metric) {
        state.metric = metric;
        syncMetricControls();
        scheduleChartRender();
      }
    };
    dom.metricButtons.forEach((btn) => btn.addEventListener('click', () => selectMetricBtn(btn)));
    setupRovingKeyNav(dom.metricButtons, selectMetricBtn);

    // 搜索输入
    dom.searchInput.addEventListener('input', () => {
      state.search = dom.searchInput.value;
      dom.searchClear.hidden = !state.search;
      renderTableOnly();
    });
    dom.searchClear.addEventListener('click', () => {
      state.search = '';
      dom.searchInput.value = '';
      dom.searchClear.hidden = true;
      renderTableOnly();
      dom.searchInput.focus();
    });
    dom.tableClearSearch.addEventListener('click', () => {
      state.search = '';
      dom.searchInput.value = '';
      dom.searchClear.hidden = true;
      renderTableOnly();
      dom.searchInput.focus();
    });

    // 工具区操作
    dom.openCostBtn.addEventListener('click', () => openCostModal(null, dom.openCostBtn));
    dom.kpiCostCard.addEventListener('click', () => openCostModal(null, dom.kpiCostCard));
    dom.kpiCostCard.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        openCostModal(null, dom.kpiCostCard);
      }
    });
    dom.exportCsvBtn.addEventListener('click', exportCurrentCsv);
    dom.themeBtn.addEventListener('click', toggleTheme);
    dom.root.querySelector('[data-theme-filter]').addEventListener('change', (event) => {
      saveTheme(event.target.value);
      applyTheme(event.target.value, true);
    });
    dom.refreshBtn.addEventListener('click', () => triggerRefresh());

    // 空态与横幅按钮
    dom.emptyPrimary.addEventListener('click', () => triggerRefresh());
    dom.emptyReset.addEventListener('click', resetFilters);
    dom.bannerRetry.addEventListener('click', () => triggerRefresh());
    dom.bannerClose.addEventListener('click', () => {
      state.bannerDismissed = true;
      renderBanner();
    });

    // Canvas 悬停交互
    dom.canvas.addEventListener('pointermove', onCanvasPointerMove);
    dom.canvas.addEventListener('pointerleave', onCanvasPointerLeave);

    // 弹窗关闭与焦点控制
    dom.modalClose.addEventListener('click', closeCostModal);
    dom.modalBackdrop.addEventListener('click', (ev) => {
      if (ev.target === dom.modalBackdrop) {
        closeCostModal();
      }
    });
    dom.modalDialog.addEventListener('keydown', onModalKeyDown);
  }

  function setupResizeObserver(dom) {
    if (state.resizeObserver) {
      state.resizeObserver.disconnect();
      state.resizeObserver = null;
    }
    if (typeof window.ResizeObserver === 'function' && dom.canvasWrap) {
      state.resizeObserver = new window.ResizeObserver(() => {
        scheduleChartRender();
      });
      state.resizeObserver.observe(dom.canvasWrap);
    }
  }

  /* ========================================================================
     主题切换
     ======================================================================== */

  function applyTheme(theme, shouldRedraw) {
    state.theme = THEMES.has(theme) ? theme : 'dark';
    const dom = state.dom;
    if (dom) {
      dom.workspace.setAttribute('data-usage-theme', state.theme);
      dom.root.querySelector('[data-theme-filter]').value = state.theme;
      // Dashboard colors belong to its own workspace. The room owns the window theme.
      dom.themeBtn.setAttribute('aria-pressed', state.theme === 'light' ? 'true' : 'false');
      dom.themeBtn.title = state.theme === 'light' ? '切换至暗色模式 (T)' : '切换至浅色模式 (T)';
    }
    if (shouldRedraw) {
      scheduleChartRender();
    }
  }

  function toggleTheme() {
    const next = state.theme === 'light' ? 'dark' : 'light';
    saveTheme(next);
    applyTheme(next, true);
  }

  /* ========================================================================
     网络请求与后台扫描轮询
     ======================================================================== */

  function clearPollTimer() {
    if (state.pollTimerId) {
      window.clearTimeout(state.pollTimerId);
      state.pollTimerId = 0;
    }
  }

  function applyApiPayload(payload) {
    if (!payload || typeof payload !== 'object') {
      throw new Error('用量接口返回了无效结果。');
    }
    const oldScan = state.scannedAt;
    state.scannedAt = safeString(payload.scannedAt || payload.snapshot?.scannedAt, '');
    const prog = payload.progress && typeof payload.progress === 'object' ? payload.progress : {};
    state.progress = {
      running: Boolean(prog.running),
      filesDone: Math.max(0,safeNumber(prog.filesDone)),
      filesTotal: Math.max(0,safeNumber(prog.filesTotal)),
      error: prog.error ? safeString(prog.error, '') : null
    };

    const snap = payload.snapshot && typeof payload.snapshot === 'object' ? payload.snapshot : null;
    // A POST contains progress only. A GET with an explicit null snapshot
    // means the server no longer has the previous scan.
    if (hasOwn(payload, 'snapshot') && !snap) {
      state.rows = [];
      state.sourcesMeta = state.pricing = null;
      state.ledger = state.titles = Object.create(null);
      state.dom.workspace.dataset.meterReady = 'false';
      if (state.modalOpen) closeCostModal();
    }
    if (snap) {
      const origin=document.getElementById('origin');
      for(const opt of origin.querySelectorAll('[data-job]'))opt.remove();
      const withSession=new Set(Object.values(payload.ledger||{}).filter(Boolean).map(x=>x.task));
      const options = new Set();
      for(const t of payload.tasks||[])if(withSession.has(t.id)){
        const key = 'job:'+t.id;
        if (options.has(key)) continue;
        options.add(key);
        const opt=new Option('任务 · '+safeString(t.prompt,'未命名任务').slice(0,35)+' · '+shortenId(t.id),key);
        opt.dataset.job='yes';origin.append(opt);
      }
      if (state.origin.startsWith('job:') && !options.has(state.origin)) state.origin = 'all';
      origin.value=state.origin;
      state.ledger=payload.ledger||{};state.connections=payload.connections||{};
      state.sourcesMeta = snap.sources && typeof snap.sources === 'object' ? snap.sources : null;
      state.pricing = snap.pricing && typeof snap.pricing === 'object' ? snap.pricing : null;
      if (!state.scannedAt || oldScan !== state.scannedAt || !state.rows.length) {
        state.rows = normalizeRows(snap.rows, state.pricing);
        if (state.modalOpen) closeCostModal();
        state.bannerDismissed = false;
        fillFilter(state.dom.modelFilter, 'model', state.modelFilter, '全部模型');
        fillFilter(state.dom.projectFilter, 'project', state.projectFilter, '全部项目');
      }
      state.titles = snap.titles && typeof snap.titles === 'object' ? snap.titles : Object.create(null);
      fillDatePreset();
      state.dom.workspace.dataset.meterReady = 'true';
    }

    if (state.progress.error) {
      state.bannerDismissed = false;
    }
  }

  function fillFilter(select, column, selected, label) {
    const distinct = [...new Set(state.rows.map((row) => row[column]))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
    const short = value => column === 'project' ? (value.split(/[\\/]/).at(-1) || value) : value;
    const counts = new Map();
    for (const value of distinct) counts.set(short(value), (counts.get(short(value)) ?? 0) + 1);
    select.replaceChildren(new Option(label, ''), ...distinct.map(value => new Option(counts.get(short(value)) > 1 ? value : short(value), value)));
    select.value = distinct.includes(selected) ? selected : '';
    if (!select.value) state[column === 'model' ? 'modelFilter' : 'projectFilter'] = '';
  }

  function fillDatePreset() {
    const { datePreset, dom } = state;
    if (datePreset === 'custom') return;
    const end = new Date();
    if (datePreset === 'yesterday') end.setDate(end.getDate() - 1);
    const start = new Date(end);
    const extra = datePreset === 'week' ? (start.getDay() + 6) % 7 : Number(datePreset) - 1;
    if (Number.isFinite(extra)) start.setDate(start.getDate() - Math.max(0, extra));
    state.dateStart = dom.dateStart.value = datePreset === 'all' ? '' : localDay(start);
    state.dateEnd = dom.dateEnd.value = datePreset === 'all' ? '' : localDay(end);
  }

  async function fetchUsageData(options) {
    const opts = options || {};
    const dom = bindDom();
    if (!dom) {
      return;
    }
    const request = ++state.requestId;
    if (!opts.silent) {
      state.loading = !state.hasLoadedOnce;
      state.errorMessage = '';
      renderAll();
    }

    try {
      const headers = {};
      headers[API_HEADER_NAME] = API_HEADER_VALUE;
      const resp = await fetch(API_DATA_URL, { headers,signal:AbortSignal.timeout(25000) });
      if (!resp.ok) {
        throw new Error('接口返回状态 ' + resp.status);
      }
      const data = await resp.json();
      if (request !== state.requestId) return;
      state.hasLoadedOnce = true;
      state.errorMessage = '';
      applyApiPayload(data);

      if (state.progress.running) {
        schedulePoll();
      } else {
        clearPollTimer();
        state.pollAttempts = 0;
        state.refreshing = false;
      }
    } catch (err) {
      if (request !== state.requestId) return;
      state.errorMessage = err && err.message ? err.message : '无法读取用量数据';
      state.bannerDismissed = false;
      clearPollTimer();
      state.refreshing = false;
      state.progress.running = false;
    } finally {
      if (request === state.requestId) {
        state.loading = false;
        renderAll();
      }
    }
  }

  async function triggerRefresh() {
    const dom = bindDom();
    if (!dom || state.refreshing) {
      return;
    }
    const request = ++state.requestId;
    clearPollTimer();
    state.pollAttempts = 0;
    state.refreshing = true;
    state.errorMessage = '';
    state.bannerDismissed = false;
    syncSyncingUi();
    renderBanner();

    try {
      const headers = { 'Content-Type': 'application/json' };
      headers[API_HEADER_NAME] = API_HEADER_VALUE;
      const resp = await fetch(API_REFRESH_URL, {signal:AbortSignal.timeout(25000),
        method: 'POST',
        headers,
        body: '{}'
      });
      if (!resp.ok) {
        throw new Error('刷新失败（状态 ' + resp.status + '）');
      }
      const data = await resp.json();
      if (request !== state.requestId) return;
      state.hasLoadedOnce = true;
      applyApiPayload(data);

      if (state.progress.running) {
        schedulePoll();
      } else {
        state.refreshing = false;
        if (!state.progress.error) await fetchUsageData({silent:true});
      }
    } catch (err) {
      if (request !== state.requestId) return;
      state.errorMessage = err && err.message ? err.message : '刷新请求失败';
      state.bannerDismissed = false;
      state.refreshing = false;
    } finally {
      if (request === state.requestId) {
        state.loading = false;
        renderAll();
      }
    }
  }

  function schedulePoll() {
    clearPollTimer();
    if (document.hidden || !isWorkspaceVisible()) return;
    state.refreshing = true;
    syncSyncingUi();
    state.pollAttempts += 1;
    state.pollTimerId = window.setTimeout(() => {
      fetchUsageData({ silent: true });
    }, Math.min(8000, POLL_INTERVAL_MS * (1 + Math.floor(state.pollAttempts / 10))));
  }

  function resetFilters() {
    const dom = state.dom;
    state.source = 'all';savePreference('desk-source','all');state.origin='all';document.getElementById('origin').value='all';
    state.datePreset = '30';
    state.modelFilter = '';
    state.projectFilter = '';
    state.search = '';
    if (dom) {
      dom.datePreset.value = '30';
      dom.modelFilter.value = '';
      dom.projectFilter.value = '';
      fillDatePreset();
      dom.searchInput.value = '';
      dom.searchClear.hidden = true;
    }
    renderAll();
  }

  /* ========================================================================
     界面渲染
     ======================================================================== */

  function resetLabel(value){
    const reset=new Date(value);
    if(!value||!Number.isFinite(reset.getTime()))return '重置时间未知';
    const pad=n=>String(n).padStart(2,'0');
    const day=localDay(reset)===localDay(new Date())?'今天':pad(reset.getMonth()+1)+'/'+pad(reset.getDate());
    return day+' '+pad(reset.getHours())+':'+pad(reset.getMinutes())+(reset<=new Date()?' 已到期，待更新':' 重置');
  }
  function renderMeterHeader(dom){
    const grid=document.getElementById('quota-grid'),day=localDay(new Date());
    const account=typeof connections==='undefined'?{}:connections;
    document.getElementById('meter-freshness').textContent='今日 · '+day.slice(5).replace('-','/')+'　'+formatScannedAt(state.scannedAt).replace(/^\S+ \d{4}-\d\d-\d\d /,'日志同步 ');
    const pending=!state.hasLoadedOnce&&state.loading;
    grid.setAttribute('aria-busy',String(pending));
    if(state.dayRows!==state.rows||state.localDay!==day){
      state.dayRows=state.rows;state.localDay=day;
      state.dayMeter=new Map();
      for(const r of state.rows){
        if(r.date!==day)continue;
        const m=state.dayMeter.get(r.source)||{total:0,credits:null,partial:false};
        m.total+=r.totalTokens;
        if(Number.isFinite(r.credits))m.credits=(m.credits??0)+r.credits;
        else m.partial=true;
        state.dayMeter.set(r.source,m);
      }
    }
    for(const src of ['codex','agy','workbuddy']){
      const id=src==='agy'?'antigravity':src;
      const live=account?.[id],report=state.connections?.[id];
      const info=live&&(!report||Number(live.at||0)>Number(report.at||0))?live:report||live;
      const amount=state.dayMeter.get(src),warning=sourceWarning(state.sourcesMeta?.[src]);
      const wins=Array.isArray(info?.windows)?info.windows.filter(w=>w&&Number.isFinite(w.remaining)&&w.remaining>=0&&w.remaining<=100):[];
      let card=grid.querySelector('[data-meter="'+src+'"]');
      if(!card){
        card=el('button','quota-box');card.type='button';card.dataset.meter=src;
        card.onclick=()=>dom.sourceButtons.find(b=>b.dataset.usageSource===src)?.click();
        grid.append(card);
      }
      card.setAttribute('aria-pressed',String(state.source===src));
      const title=el('span','meter-title'),icon=el('img');
      icon.alt='';icon.src='icons/'+id+'.png';
      const badge=el('span','meter-icon');badge.append(icon);
      title.append(badge,el('b','',formatSourceLabel(src)),el('span','meter-day','今日用量'));
      const sum=el(pending?'span':'strong','meter-amount',pending?'同步中…':amount?formatFullInt(amount.total)+' Token':
        !state.hasLoadedOnce&&state.errorMessage?'同步失败':warning||'今日暂无记录');
      const body=el('span','meter-windows');
      if(amount?.credits!=null){
        const credits=el('span','meter-credit','消耗 '+amount.credits.toFixed(2)+' 积分'+(amount.partial?'（部分）':''));
        body.append(credits);
      }
      for(const w of wins){
        const line=el('span','meter-window');
        const label=String(w.window||'').replace(/^5h(?: limit)?$/i,'5 小时').replace(/^weekly(?: limit)?$|^周$/i,'每周');
        const group=String(w.group||'').replace(/\s+Models$/i,'').replace('Claude and GPT','Claude / GPT');
        const name=group&&group.toLowerCase()!==id.toLowerCase()?group+' '+label:label;
        const pct=w.remaining>0&&w.remaining<.1?'<0.1':Number(w.remaining.toFixed(1)).toString();
        line.append(el('span','',name||'订阅额度'),el('b','','剩余 '+pct+'%'),el('span','meter-reset',resetLabel(w.reset)));
        line.title=[w.group,w.window,info.at?formatScannedAt(info.at):'同步时间未知'].filter(Boolean).join(' · ');
        body.append(line);
      }
      if(!wins.length){
        const text=pending||info?.status==='检测中'?'正在检测订阅额度':id==='workbuddy'?'客户端未返回积分余额':'客户端未返回订阅额度';
        const status=el('span','meter-missing',text);
        status.title=info?.reason||info?.status||'请在官方客户端核对';
        body.append(status);
      }
      if(amount&&warning)body.append(el('span','meter-missing',warning));
      card.title='按 '+formatSourceLabel(src)+' 筛选下方报表。今日统计不随筛选变化。';
      const key=JSON.stringify([day,pending,title.textContent,sum.textContent,body.textContent,info?.at,info?.reason]);
      if(card.meterKey!==key){card.meterKey=key;card.replaceChildren(title,sum,body)}
    }
  }
  function renderMeterGroups(){
    const list=document.getElementById('meter-groups');
    for(const [key,label] of Object.entries(meterLanes)){
      let button=list.querySelector('[data-meter-filter="'+key+'"]');
      if(!button){
        button=el('button','meter-group');button.type='button';button.dataset.meterFilter=key;
        button.append(el('span','',label),el('b'),el('small'));list.append(button);
      }
      const g=state.meterGroups[key];
      button.children[1].textContent=formatFullInt(g.total)+' Token';
      button.children[2].textContent=(g.tasks.size?g.tasks.size+' 项任务 · ':'')+g.sessions.size+' 个会话';
      button.setAttribute('aria-pressed',String(state.origin===key));
      button.disabled=!g.sessions.size;
    }
  }
  function meterFilters(open){
    document.getElementById('meter-filters').hidden=!open;
    document.getElementById('meter-more').setAttribute('aria-expanded',String(open));
  }
  function syncTopControls() {
    const dom = state.dom;
    if (!dom) {
      return;
    }
    dom.viewTabs.forEach((btn) => {
      const active = btn.getAttribute('data-usage-view') === state.view;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.tabIndex = active ? 0 : -1;
    });

    dom.sourceButtons.forEach((btn) => {
      const active = btn.getAttribute('data-usage-source') === state.source;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
    });

    dom.dateClear.hidden = !(state.dateStart || state.dateEnd);
    dom.exportCsvBtn.disabled = state.tableRecords.length === 0;
    dom.openCostBtn.disabled = state.filteredRows.length === 0;
    renderMeterHeader(dom);
    renderMeterGroups();
    const n=Number(!!state.projectFilter)+Number(!!state.modelFilter)+Number(state.datePreset==='custom');
    document.querySelector('#meter-more span').textContent='筛选'+(n?' · '+n:'');
    const missing=[...new Set(state.filteredRows.filter(r=>r.unpricedCount>0).map(r=>r.model))];
    document.getElementById('pricing-status').textContent='API 等价估值 · 内置价表 '+(state.pricing?.checkedAt||'时间未知')+' · 官方来源见成本明细。'+(missing.length?'缺价或部分缺价 '+missing.slice(0,8).join('、')+'。':'')+' 积分与订阅额度单列。';
    syncMetricControls();
    syncSyncingUi();
  }

  function syncMetricControls() {
    const dom = state.dom;
    if (!dom) {
      return;
    }
    dom.metricButtons.forEach((btn) => {
      const active = btn.getAttribute('data-trend-metric') === state.metric;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
    });
  }

  function syncSyncingUi() {
    const dom = state.dom;
    if (!dom) {
      return;
    }
    const busy = Boolean(state.refreshing || state.progress.running);
    dom.refreshBtn.classList.toggle('is-syncing', busy);
    dom.refreshBtn.setAttribute('aria-busy', busy ? 'true' : 'false');
  }

  function sourceWarning(info) {
    if (!info) return '';
    if (info.state === 'missing') return '未找到日志目录';
    if (info.state === 'unreadable') return '日志目录不可读';
    if (info.state === 'partial' || info.errors > 0) return '数据不完整，' + (info.errors || 1) + ' 项读取错误';
    return '';
  }

  function renderBanner() {
    const dom = state.dom;
    if (!dom) {
      return;
    }
    const errText = state.errorMessage || state.progress.error || '';
    if (errText && !state.bannerDismissed) {
      dom.banner.hidden = false;
      dom.banner.classList.add('is-error');
      dom.bannerText.textContent = errText;
      dom.bannerRetry.hidden = false;
      return;
    }
    if ((state.progress.running || state.refreshing) && state.hasLoadedOnce) {
      dom.banner.hidden = false;
      dom.banner.classList.remove('is-error');
      const {filesDone,filesTotal} = state.progress;
      dom.bannerText.textContent = '正在扫描本地用量日志' + (filesTotal ? ' · ' + filesDone + ' / ' + filesTotal + ' 个文件' : '')
        + (state.rows.length ? '，当前为上次快照。' : '，完成后将自动更新。');
      dom.bannerRetry.hidden = true;
      return;
    }
    const warnings = Object.entries(state.sourcesMeta || {}).flatMap(([source,info]) => {
      const warning = sourceWarning(info);
      return warning ? [formatSourceLabel(source) + ' ' + warning] : [];
    });
    if (warnings.length && !state.bannerDismissed) {
      dom.banner.hidden = false;
      dom.banner.classList.add('is-error');
      dom.bannerText.textContent = warnings.join(' · ') + '。仅统计读取成功的记录。';
      dom.bannerRetry.hidden = false;
      return;
    }
    dom.banner.hidden = true;
  }

  function renderAll() {
    const dom = state.dom;
    if (!dom) {
      return;
    }

    applyGlobalFilters();
    syncTopControls();
    renderBanner();

    // 首次加载骨架
    if (state.loading && !state.hasLoadedOnce) {
      dom.loadingPanel.hidden = false;
      dom.emptyPanel.hidden = true;
      dom.contentPanel.hidden = true;
      return;
    }

    dom.loadingPanel.hidden = true;

    // 首次请求失败且无本地缓存行
    if (!state.hasLoadedOnce && state.errorMessage && state.rows.length === 0) {
      dom.emptyPanel.hidden = false;
      dom.contentPanel.hidden = true;
      dom.emptyTitle.textContent = '暂时无法获取用量数据';
      dom.emptyDesc.textContent = state.errorMessage;
      dom.emptyPrimary.textContent = '重新加载';
      dom.emptyReset.hidden = true;
      return;
    }

    // 快照完全为空
    if (state.rows.length === 0) {
      dom.emptyPanel.hidden = false;
      dom.contentPanel.hidden = true;
      dom.emptyTitle.textContent = '暂无用量记录';
      dom.emptyDesc.textContent = state.progress.running
        ? '正在后台扫描本地日志，请稍候…'
        : '点击立即刷新以扫描 Codex、Antigravity 与 WorkBuddy 用量日志。';
      dom.emptyPrimary.textContent = '立即刷新';
      dom.emptyReset.hidden = true;
      return;
    }

    // 筛选后无数据
    if (state.filteredRows.length === 0) {
      dom.emptyPanel.hidden = false;
      dom.contentPanel.hidden = true;
      dom.emptyTitle.textContent = '当前筛选范围内无记录';
      dom.emptyDesc.textContent = '可以调整来源或起止日期，或一键恢复全部区间。';
      dom.emptyPrimary.textContent = '重新扫描';
      dom.emptyReset.hidden = false;
      return;
    }

    // 正常数据态
    dom.emptyPanel.hidden = true;
    dom.contentPanel.hidden = false;

    const summary = summarizeRows(state.filteredRows);
    renderKpis(summary);
    renderBreakdown(summary);
    renderTable(dom);
    dom.scannedMeta.textContent = formatScannedAt(state.scannedAt);
    scheduleChartRender();
  }

  function estimate(row,short=false){
    if (row.totalTokens > 0 && row.unpricedCount >= row.totalTokens) return '暂无估值';
    return formatUsd(row.cost,short) + (row.unpricedCount > 0 ? '（部分）' : '');
  }
  function renderKpis(summary) {
    const dom = state.dom;
    dom.kpiTokens.textContent = formatCompactInt(summary.totalTokens);
    dom.kpiTokens.title = formatFullInt(summary.totalTokens) + ' tokens';
    dom.kpiTokenTag.textContent = '缓存命中 ' + formatPercent(summary.cacheRate);
    dom.kpiTokensSub.textContent =
      '输出 ' + formatCompactInt(summary.output) +
      (summary.reasoning > 0 ? ' · 推理 ' + formatCompactInt(summary.reasoning) : '');

    const costPrefix = summary.approximateCount > 0 ? '~' : '';
    dom.kpiCost.textContent = costPrefix + estimate(summary);
    dom.kpiCostSub.textContent = summary.unpricedCount > 0
      ? formatCompactInt(summary.unpricedCount) + ' Token 缺少单价'
      : '均价 ' + formatUsd(summary.blendedPerMillion, false) + ' / 1M';

    dom.kpiCalls.textContent = formatCompactInt(summary.calls);
    dom.kpiCalls.title = formatFullInt(summary.calls) + ' 条计量记录';
    dom.kpiCallsTag.textContent = summary.days.size + ' 天';
    dom.kpiCallsSub.textContent = '均次 ' + formatCompactInt(summary.avgTokensPerCall) + ' tokens';

    if (state.view === 'models') {
      dom.kpiFourthLabel.textContent = '模型数';
      dom.kpiFourth.textContent = formatFullInt(summary.models.size);
      dom.kpiFourthTag.textContent = summary.sources.size + ' 来源';
      dom.kpiFourthSub.textContent = '覆盖 ' + summary.projects.size + ' 个项目';
    } else if (state.view === 'projects') {
      dom.kpiFourthLabel.textContent = '项目数';
      dom.kpiFourth.textContent = formatFullInt(summary.projects.size);
      dom.kpiFourthTag.textContent = summary.sessions.size + ' 会话';
      dom.kpiFourthSub.textContent = '涉及 ' + summary.models.size + ' 个模型';
    } else {
      dom.kpiFourthLabel.textContent = '活跃会话';
      dom.kpiFourth.textContent = formatFullInt(summary.sessions.size);
      dom.kpiFourthTag.textContent = summary.models.size + ' 模型';
      const avgSessionCost = summary.sessions.size > 0 ? summary.cost / summary.sessions.size : 0;
      dom.kpiFourthSub.textContent = summary.unpricedCount?'仅统计已定价部分':'均会话 '+formatUsd(avgSessionCost, false);
    }

    // 趋势时间跨度简标
    if (state.dailySeries.length > 0) {
      const first = state.dailySeries[0].date;
      const last = state.dailySeries[state.dailySeries.length - 1].date;
      const range = first === last ? first : (first + ' — ' + last);
      dom.trendRangeLabel.textContent = state.dailySeries[0].weekly ? range + ' · 按周' : range;
    } else {
      dom.trendRangeLabel.textContent = '';
    }
  }

  function renderBreakdown(summary) {
    const dom = state.dom;
    dom.breakdownMeta.textContent = formatCompactInt(summary.totalTokens) + ' tok';

    // Token 构成堆叠条（Fresh / CacheRead / CacheWrite / Output）
    const total = Math.max(summary.totalTokens, 1);
    const segments = [
      { key: 'fresh', label: '新输入', value: summary.fresh, cls: 'usage-seg-fresh', colorVar: 'var(--u-tok-fresh)' },
      { key: 'cacheRead', label: '缓存读取', value: summary.cacheRead, cls: 'usage-seg-cache-read', colorVar: 'var(--u-tok-cache-read)' },
      { key: 'cacheWrite', label: '缓存写入', value: summary.cacheWrite, cls: 'usage-seg-cache-write', colorVar: 'var(--u-tok-cache-write)' },
      { key: 'output', label: '输出(含推理)', value: summary.output, cls: 'usage-seg-output', colorVar: 'var(--u-tok-output)' }
    ];

    const barNodes = [];
    const legendNodes = [];
    for (let i = 0; i < segments.length; i += 1) {
      const s = segments[i];
      const ratio = s.value / total;
      if (s.value > 0) {
        const segEl = el('div', 'usage-stack-seg ' + s.cls);
        segEl.style.width = Math.max(ratio * 100, 1.5).toFixed(2) + '%';
        segEl.title = s.label + '：' + formatFullInt(s.value) + ' (' + formatPercent(ratio) + ')';
        barNodes.push(segEl);
      }

      const li = el('li', 'usage-legend-item');
      const left = el('span', 'usage-legend-left');
      const dot = el('span', 'usage-dot');
      dot.style.background = s.colorVar;
      left.append(dot, el('span', '', s.label));
      const val = el('span', 'usage-legend-val', formatCompactInt(s.value) + ' · ' + formatPercent(ratio));
      li.append(left, val);
      legendNodes.push(li);
    }
    dom.tokenStackBar.replaceChildren(...barNodes);
    dom.tokenLegend.replaceChildren(...legendNodes);

    // 下半区：总览展示来源分布（若只看单来源则展示 Top 模型），其余维度展示对应 Top 4
    const showSources = state.view === 'overview' && state.source === 'all';
    const items = [];

    if (showSources) {
      dom.sideListTitle.textContent = '来源分布';
      dom.sideListMeta.textContent = '按总 Token';
      const bySrc = new Map();
      for (let i = 0; i < state.filteredRows.length; i += 1) {
        const r = state.filteredRows[i];
        const prev = bySrc.get(r.source) || { tokens: 0, cost: 0, missing:0 };
        prev.tokens += r.totalTokens;prev.missing=(prev.missing||0)+r.unpricedCount;
        prev.cost += r.cost;
        bySrc.set(r.source, prev);
      }
      const order = ['codex', 'agy','workbuddy'];
      bySrc.forEach((_, k) => {
        if (!order.includes(k)) {
          order.push(k);
        }
      });
      for (let i = 0; i < order.length; i += 1) {
        const k = order[i];
        const stat = bySrc.get(k);
        if (!stat) {
          continue;
        }
        items.push({
          name: formatSourceLabel(k),
          stat: formatCompactInt(stat.tokens) + ' · ' + (stat.missing>=stat.tokens?'暂无估值':formatUsd(stat.cost, true)),
          ratio: summary.totalTokens > 0 ? stat.tokens / summary.totalTokens : 0,
          fillClass: k === 'codex' ? 'is-codex' : (k === 'agy' ? 'is-agy' : k==='workbuddy'?'is-workbuddy':'')
        });
      }
    } else {
      const targetView = state.view === 'overview' ? 'models' : state.view;
      dom.sideListTitle.textContent =
        targetView === 'models' ? 'Top 模型' : (targetView === 'projects' ? 'Top 项目' : 'Top 会话');
      const useCost = summary.cost > 0 && !summary.unpricedCount;
      dom.sideListMeta.textContent = useCost ? '按估值' : '按总 Token';
      const value = row => useCost ? row.cost : row.totalTokens;
      const topList = buildTableRecords(state.filteredRows, targetView, '')
        .sort((a, b) => (value(b) - value(a)) || (b.totalTokens - a.totalTokens))
        .slice(0, 4);
      const maxMetric = topList.length && value(topList[0]) || 1;

      for (let i = 0; i < topList.length; i += 1) {
        const rec = topList[i];
        const ratio = (useCost ? rec.cost : rec.totalTokens) / maxMetric;
        items.push({
          name: rec.sourcesList.length === 1 && state.source === 'all' ? formatSourceLabel(rec.sourcesList[0]) + ' · ' + rec.label : rec.label,
          stat: estimate(rec,true) + ' · ' + formatCompactInt(rec.totalTokens),
          ratio,
          fillClass: rec.sourcesList.length === 1
            ? (rec.sourcesList[0] === 'codex' ? 'is-codex' : (rec.sourcesList[0] === 'agy' ? 'is-agy' : rec.sourcesList[0]==='workbuddy'?'is-workbuddy':''))
            : ''
        });
      }
    }

    const rankNodes = items.map((item) => {
      const li = el('li', 'usage-rank-item');
      const top = el('div', 'usage-rank-top');
      const nameEl = el('span', 'usage-rank-name', item.name);
      nameEl.title = item.name;
      top.append(nameEl, el('span', 'usage-rank-stat', item.stat));
      const track = el('div', 'usage-rank-track');
      const fill = el('div', 'usage-rank-fill' + (item.fillClass ? ' ' + item.fillClass : ''));
      fill.style.width = Math.max(Math.min(item.ratio * 100, 100), item.ratio > 0 ? 3 : 0).toFixed(1) + '%';
      track.append(fill);
      li.append(top, track);
      return li;
    });
    dom.sideRankList.replaceChildren(...rankNodes);
  }

  /* ========================================================================
     明细表渲染与排序
     ======================================================================== */

  function getColumnsForView(view) {
    if (view === 'overview') {
      return [
        { key: 'date', label: '日期', num: false },
        { key: 'sources', label: '来源', num: false, sortable: false },
        { key: 'topModel', label: '主力模型', num: false },
        { key: 'calls', label: '记录数', num: true },
        { key: 'totalTokens', label: '总 Token', num: true },
        { key: 'cacheRate', label: '缓存命中', num: true },
        { key: 'output', label: '输出 / 推理', num: true },
        { key: 'cost', label: '费用', num: true }
      ];
    }
    if (view === 'models') {
      return [
        { key: 'label', label: '模型', num: false },
        { key: 'sources', label: '来源', num: false, sortable: false },
        { key: 'calls', label: '记录数', num: true },
        { key: 'totalTokens', label: '总 Token', num: true },
        { key: 'cacheRate', label: '缓存命中', num: true },
        { key: 'output', label: '输出 / 推理', num: true },
        { key: 'cost', label: '费用', num: true }
      ];
    }
    if (view === 'projects') {
      return [
        { key: 'label', label: '项目', num: false },
        { key: 'sources', label: '来源', num: false, sortable: false },
        { key: 'sessionCount', label: '会话', num: true },
        { key: 'calls', label: '记录数', num: true },
        { key: 'totalTokens', label: '总 Token', num: true },
        { key: 'cacheRate', label: '缓存命中', num: true },
        { key: 'cost', label: '费用', num: true }
      ];
    }
    return [
      { key: 'label', label: '会话', num: false },
      { key: 'date', label: '日期', num: false },
      { key: 'sources', label: '来源', num: false, sortable: false },
      { key: 'primaryProject', label: '项目', num: false },
      { key: 'topModel', label: '主模型', num: false },
      { key: 'calls', label: '记录数', num: true },
      { key: 'totalTokens', label: '总 Token', num: true },
      { key: 'cost', label: '费用', num: true }
    ];
  }

  function renderTableOnly() {
    const dom = state.dom;
    if (!dom) {
      return;
    }
    state.tableRecords = buildTableRecords(state.filteredRows, state.view);
    dom.exportCsvBtn.disabled = state.tableRecords.length === 0;
    renderTable(dom);
  }

  function renderSourceBadges(sourcesList) {
    const wrap = el('span', 'usage-badge-group');
    for (let i = 0; i < sourcesList.length; i += 1) {
      const s = sourcesList[i];
      const cls = s === 'codex' ? 'is-codex' : (s === 'agy' ? 'is-agy' : '');
      wrap.append(el('span', 'usage-src-badge ' + cls, formatSourceLabel(s)));
    }
    return wrap;
  }

  function renderTable(dom) {
    dom.tableTitle.textContent = VIEW_TITLES[state.view] || '明细';
    dom.tableCount.textContent = formatFullInt(state.tableRecords.length);

    const cols = getColumnsForView(state.view);
    const sortCfg = state.sortByView[state.view] || DEFAULT_SORT[state.view];

    // 表头
    const headTr = document.createElement('tr');
    for (let i = 0; i < cols.length; i += 1) {
      const col = cols[i];
      const th = document.createElement('th');
      th.scope = 'col';
      if (col.num) {
        th.classList.add('is-num');
      }
      if (col.sortable === false) {
        th.textContent = col.label;
      } else {
        const isSorted = sortCfg.key === col.key;
        th.setAttribute('aria-sort', isSorted ? (sortCfg.dir === 'asc' ? 'ascending' : 'descending') : 'none');
        const btn = el('button', 'usage-sort-btn' + (isSorted ? ' is-sorted' : ''));
        btn.type = 'button';
        btn.append(el('span', '', col.label));
        const arrow = el('span', 'usage-sort-arrow', isSorted ? (sortCfg.dir === 'asc' ? '▲' : '▼') : '↕');
        arrow.setAttribute('aria-hidden', 'true');
        btn.append(arrow);
        btn.addEventListener('click', () => {
          const cur = state.sortByView[state.view] || DEFAULT_SORT[state.view];
          if (cur.key === col.key) {
            state.sortByView[state.view] = { key: col.key, dir: cur.dir === 'desc' ? 'asc' : 'desc' };
          } else {
            state.sortByView[state.view] = { key: col.key, dir: col.num || col.key === 'date' ? 'desc' : 'asc' };
          }
          renderTableOnly();
        });
        th.append(btn);
      }
      headTr.append(th);
    }
    dom.thead.replaceChildren(headTr);

    // 表体
    if (state.tableRecords.length === 0) {
      dom.tbody.replaceChildren();
      dom.tableEmpty.hidden = false;
      return;
    }
    dom.tableEmpty.hidden = true;

    const frag = document.createDocumentFragment();
    for (let i = 0; i < state.tableRecords.length; i += 1) {
      const rec = state.tableRecords[i];
      const tr = document.createElement('tr');
      tr.tabIndex = 0;
      tr.setAttribute('aria-label', rec.label + '，费用 ' + estimate(rec) + '，按回车查看成本细分');

      for (let c = 0; c < cols.length; c += 1) {
        const col = cols[c];
        const td = document.createElement('td');
        if (col.num) {
          td.classList.add('is-num');
        }

        if (col.key === 'date') {
          td.textContent = state.view === 'overview' ? rec.label : rec.dateRange;
          td.classList.add('usage-cell-muted');
        } else if (col.key === 'label') {
          const box = el('div', 'usage-cell-primary');
          const titleEl = el('span', 'usage-cell-title', rec.label);
          titleEl.title = rec.label;
          box.append(titleEl);
          if (rec.subLabel && rec.subLabel !== rec.label) {
            const subEl = el('span', 'usage-cell-sub', rec.subLabel);
            subEl.title = rec.subLabel;
            box.append(subEl);
          }
          td.append(box);
        } else if (col.key === 'sources') {
          td.append(renderSourceBadges(rec.sourcesList));
        } else if (col.key === 'topModel') {
          const mText = state.view === 'overview' && rec.modelCount > 1
            ? rec.topModel + ' +' + (rec.modelCount - 1)
            : rec.topModel;
          td.textContent = mText;
          td.title = rec.topModel;
          td.classList.add('usage-cell-muted');
        } else if (col.key === 'primaryProject') {
          td.textContent = rec.primaryProject;
          td.title = rec.primaryProject;
          td.classList.add('usage-cell-muted');
        } else if (col.key === 'sessionCount') {
          td.textContent = formatFullInt(rec.sessionCount);
        } else if (col.key === 'calls') {
          td.textContent = formatFullInt(rec.calls);
        } else if (col.key === 'totalTokens') {
          td.textContent = formatCompactInt(rec.totalTokens);
          td.title = formatFullInt(rec.totalTokens) + ' tokens';
        } else if (col.key === 'cacheRate') {
          td.textContent = formatPercent(rec.cacheRate);
          td.classList.add('usage-cell-muted');
        } else if (col.key === 'output') {
          td.textContent = rec.reasoning > 0
            ? formatCompactInt(rec.output) + ' (' + formatCompactInt(rec.reasoning) + ')'
            : formatCompactInt(rec.output);
          td.title = '输出 ' + formatFullInt(rec.output) + '（含推理 ' + formatFullInt(rec.reasoning) + '）';
          td.classList.add('usage-cell-muted');
        } else if (col.key === 'cost') {
          td.classList.add('usage-cell-cost');
          const costStr = (rec.approximate ? '~' : '') + estimate(rec);
          td.append(document.createTextNode(costStr));
          if (rec.unpricedCount > 0) {
            const flag = el('span', 'usage-flag-pill', '缺价');
            flag.title = formatFullInt(rec.unpricedCount) + ' Token 缺少单价';
            td.append(flag);
          }
        }
        tr.append(td);
      }

      tr.addEventListener('click', () => openCostModal(rec, tr));
      tr.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          openCostModal(rec, tr);
        }
      });
      frag.append(tr);
    }
    dom.tbody.replaceChildren(frag);
  }

  /* ========================================================================
     高清 DPR Canvas 趋势图（2K / 1280px 绝对锐利）
     ======================================================================== */

  function scheduleChartRender() {
    if (state.rafChartId) {
      window.cancelAnimationFrame(state.rafChartId);
    }
    state.rafChartId = window.requestAnimationFrame(() => {
      state.rafChartId = 0;
      renderTrendChart();
    });
  }

  function getThemeColors() {
    const cs = window.getComputedStyle(state.dom.workspace);
    const pick = (name, fb) => cs.getPropertyValue(name).trim() || fb;
    return {
      text: pick('--u-text', '#f5efe8'),
      text2: pick('--u-text-2', '#b8acc4'),
      text3: pick('--u-text-3', '#837790'),
      border: pick('--u-border', 'rgba(235, 202, 164, 0.12)'),
      copper: pick('--u-copper', '#d89b5e'),
      copperBright: pick('--u-copper-bright', '#f0c997'),
      agy: pick('--u-src-agy', '#a98df0'),
      surface: pick('--u-surface', '#181420'),
      isLight: state.theme === 'light'
    };
  }

  function niceMax(rawMax) {
    if (rawMax <= 0) {
      return 1;
    }
    const exp = Math.pow(10, Math.floor(Math.log10(rawMax)));
    const frac = rawMax / exp;
    let nice;
    if (frac <= 1.2) {
      nice = 1.2;
    } else if (frac <= 1.5) {
      nice = 1.5;
    } else if (frac <= 2) {
      nice = 2;
    } else if (frac <= 2.5) {
      nice = 2.5;
    } else if (frac <= 3) {
      nice = 3;
    } else if (frac <= 4) {
      nice = 4;
    } else if (frac <= 5) {
      nice = 5;
    } else if (frac <= 6) {
      nice = 6;
    } else if (frac <= 8) {
      nice = 8;
    } else {
      nice = 10;
    }
    return nice * exp;
  }

  function drawRoundedRectTop(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h);
    ctx.beginPath();
    ctx.moveTo(x, y + h);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h);
    ctx.closePath();
  }

  function renderTrendChart() {
    const dom = state.dom;
    if (!dom || dom.contentPanel.hidden) {
      return;
    }
    const canvas = dom.canvas;
    const wrap = dom.canvasWrap;
    const rect = wrap.getBoundingClientRect();
    const width = Math.floor(rect.width);
    const height = Math.floor(rect.height);
    if (width < 40 || height < 40) {
      return;
    }

    const dpr = Math.max(window.devicePixelRatio || 1, 1);
    const pixelW = Math.round(width * dpr);
    const pixelH = Math.round(height * dpr);
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const series = state.dailySeries;
    const colors = getThemeColors();
    state.chartPoints = [];

    if (series.length === 0) {
      ctx.fillStyle = colors.text3;
      ctx.font = '13px "Segoe UI", "Microsoft YaHei UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('暂无趋势数据', width / 2, height / 2);
      return;
    }

    const hasPrices = series.some(point => point.totalTokens > point.unpricedCount);
    const metric = !hasPrices && state.metric === 'both' ? 'tokens' : state.metric;
    if (!hasPrices && metric === 'cost') {
      ctx.fillStyle = colors.text2;
      ctx.font = '13px "Segoe UI", "Microsoft YaHei UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('所选记录暂无单价，可切换至 Token 趋势', width / 2, height / 2);
      return;
    }
    const padLeft = metric === 'cost' ? 74 : 56;
    const padRight = metric === 'both' ? 74 : 16;
    const padTop = 16;
    const padBottom = 30;
    const plotW = Math.max(width - padLeft - padRight, 20);
    const plotH = Math.max(height - padTop - padBottom, 20);

    let maxTok = 0;
    let maxCost = 0;
    for (let i = 0; i < series.length; i += 1) {
      if (series[i].totalTokens > maxTok) {
        maxTok = series[i].totalTokens;
      }
      if (series[i].cost > maxCost) {
        maxCost = series[i].cost;
      }
    }
    const yMaxTok = niceMax(maxTok);
    const yMaxCost = niceMax(maxCost);

    const gridSteps = 4;
    ctx.font = '11px "Cascadia Mono", "Consolas", monospace';
    ctx.textBaseline = 'middle';

    // 水平网格线（半像素对齐保证 2K 下 1px 锐利）
    for (let i = 0; i <= gridSteps; i += 1) {
      const ratio = i / gridSteps;
      const y = Math.floor(padTop + plotH * (1 - ratio)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.strokeStyle = i === 0 ? colors.border : (colors.isLight ? 'rgba(45,34,56,0.08)' : 'rgba(235,202,164,0.075)');
      ctx.lineWidth = 1;
      ctx.stroke();

      // 左 Y 轴刻度
      ctx.fillStyle = colors.text3;
      ctx.textAlign = 'right';
      const leftVal = metric === 'cost' ? yMaxCost * ratio : yMaxTok * ratio;
      const leftLabel = metric === 'cost' ? formatUsd(leftVal, true) : formatCompactInt(leftVal);
      ctx.fillText(leftLabel, padLeft - 8, y);

      // 双轴右 Y 轴刻度（费用）
      if (metric === 'both') {
        ctx.textAlign = 'left';
        ctx.fillStyle = colors.copper;
        ctx.fillText(formatUsd(yMaxCost * ratio, true), padLeft + plotW + 8, y);
      }
    }

    // 计算 X 坐标
    const n = series.length;
    const useBarsOnly = n <= 3 && metric !== 'both';
    const points = [];
    for (let i = 0; i < n; i += 1) {
      const item = series[i];
      const x = n === 1
        ? padLeft + plotW / 2
        : (useBarsOnly || metric === 'both'
          ? padLeft + ((i + 0.5) / n) * plotW
          : padLeft + (i / (n - 1)) * plotW);
      const yTok = padTop + plotH * (1 - (item.totalTokens / yMaxTok));
      const yCost = item.totalTokens && item.unpricedCount >= item.totalTokens
        ? null : padTop + plotH * (1 - (item.cost / yMaxCost));
      points.push({ x, yTok, yCost, item });
    }
    state.chartPoints = points;

    // 绘制数据系列
    if (metric === 'both') {
      const slotW = plotW / Math.max(n, 1);
      const barW = Math.max(Math.min(slotW * 0.54, 28), 3);
      for (let i = 0; i < points.length; i += 1) {
        const p = points[i];
        const barH = Math.max((padTop + plotH) - p.yTok, p.item.totalTokens > 0 ? 2 : 0);
        if (barH > 0) {
          drawRoundedRectTop(ctx, p.x - barW / 2, p.yTok, barW, barH, 3);
          ctx.fillStyle = i === state.hoveredIndex
            ? (colors.isLight ? 'rgba(109, 80, 194, 0.42)' : 'rgba(169, 141, 240, 0.48)')
            : (colors.isLight ? 'rgba(109, 80, 194, 0.22)' : 'rgba(169, 141, 240, 0.24)');
          ctx.fill();
        }
      }
      drawLineSeries(ctx, points, 'yCost', padTop, plotH, colors.copperBright, colors.isLight ? 'rgba(168,98,36,0.14)' : 'rgba(216,155,94,0.16)', false);
    } else if (useBarsOnly) {
      const slotW = plotW / Math.max(n, 1);
      const barW = Math.min(slotW * 0.36, 48);
      const yKey = metric === 'cost' ? 'yCost' : 'yTok';
      for (let i = 0; i < points.length; i += 1) {
        const p = points[i];
        const y = p[yKey];
        if (y === null || y >= padTop + plotH) continue;
        const barH = Math.max((padTop + plotH) - y, 2);
        const grad = ctx.createLinearGradient(0, y, 0, padTop + plotH);
        grad.addColorStop(0, colors.copperBright);
        grad.addColorStop(1,'rgba(77,132,241,.12)');
        drawRoundedRectTop(ctx, p.x - barW / 2, y, barW, barH, 5);
        ctx.fillStyle = grad;
        ctx.fill();
      }
    } else {
      const yKey = metric === 'cost' ? 'yCost' : 'yTok';
      const lineColor = metric === 'cost' ? colors.copperBright : colors.copper;
      const areaTop = metric==='cost'?'rgba(19,170,172,.2)':'rgba(73,117,243,.23)';
      drawLineSeries(ctx, points, yKey, padTop, plotH, lineColor, areaTop, true);
    }

    // X 轴日期标签（防拥挤自动抽稀）
    const maxLabels = Math.max(2, Math.floor(plotW / 76));
    const step = Math.max(1, Math.ceil(n / maxLabels));
    ctx.fillStyle = colors.text3;
    ctx.font = '11px "Cascadia Mono", "Consolas", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = 0; i < n; i += step) {
      const p = points[i];
      ctx.fillText(p.item.date.slice(5), p.x, padTop + plotH + 10);
    }
    if (n > 1 && (n - 1) % step !== 0) {
      const last = points[n - 1];
      const prevIdx = Math.floor((n - 1) / step) * step;
      if (last.x - points[prevIdx].x > 54) {
        ctx.fillText(last.item.date.slice(5), last.x, padTop + plotH + 10);
      }
    }

    // 悬停高亮十字准线与圆点
    if (state.hoveredIndex >= 0 && state.hoveredIndex < points.length) {
      const hp = points[state.hoveredIndex];
      const lineX = Math.floor(hp.x) + 0.5;
      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([3, 3]);
      ctx.moveTo(lineX, padTop);
      ctx.lineTo(lineX, padTop + plotH);
      ctx.strokeStyle = colors.copper;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();

      const drawDot = (y, strokeColor) => {
        if (y === null) return;
        ctx.beginPath();
        ctx.arc(hp.x, y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = colors.surface;
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = strokeColor;
        ctx.stroke();
      };

      if (metric === 'both') {
        drawDot(hp.yTok, colors.agy);
        drawDot(hp.yCost, colors.copperBright);
      } else if (metric === 'cost') {
        drawDot(hp.yCost, colors.copperBright);
      } else {
        drawDot(hp.yTok, colors.copperBright);
      }
    }
  }

  function drawLineSeries(ctx, points, yKey, padTop, plotH, strokeColor, fillTopColor, fillArea) {
    if (points.length === 0) {
      return;
    }
    if (yKey === 'yCost' && points.some(p => p.yCost === null)) {
      let start = 0;
      for (let i = 0; i <= points.length; i++) {
        if (i === points.length || points[i].yCost === null) {
          if (i > start) drawLineSeries(ctx, points.slice(start,i), yKey, padTop, plotH, strokeColor, fillTopColor, fillArea);
          start = i + 1;
        }
      }
      return;
    }
    if (fillArea && points.length > 1) {
      const grad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
      grad.addColorStop(0, fillTopColor);
      grad.addColorStop(1, yKey==='yTok'?'rgba(73,117,243,0)':'rgba(19,170,172,0)');
      ctx.beginPath();
      ctx.moveTo(points[0].x, padTop + plotH);
      for (let i = 0; i < points.length; i += 1) {
        ctx.lineTo(points[i].x, points[i][yKey]);
      }
      ctx.lineTo(points[points.length - 1].x, padTop + plotH);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
    }

    ctx.beginPath();
    for (let i = 0; i < points.length; i += 1) {
      const p = points[i];
      if (i === 0) {
        ctx.moveTo(p.x, p[yKey]);
      } else {
        ctx.lineTo(p.x, p[yKey]);
      }
    }
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();

    if (points.length <= 18) {
      for (let i = 0; i < points.length; i += 1) {
        const p = points[i];
        ctx.beginPath();
        ctx.arc(p.x, p[yKey], 2.6, 0, Math.PI * 2);
        ctx.fillStyle = strokeColor;
        ctx.fill();
      }
    }
  }

  function onCanvasPointerMove(ev) {
    const dom = state.dom;
    if (!dom || state.chartPoints.length === 0) {
      return;
    }
    const rect = dom.canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < state.chartPoints.length; i += 1) {
      const dist = Math.abs(state.chartPoints[i].x - x);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    if (bestIdx !== state.hoveredIndex) {
      state.hoveredIndex = bestIdx;
      renderTrendChart();
    }
    showChartTooltip(state.chartPoints[bestIdx], rect.width, rect.height);
  }

  function onCanvasPointerLeave() {
    const dom = state.dom;
    state.hoveredIndex = -1;
    if (dom) {
      dom.tooltip.hidden = true;
    }
    renderTrendChart();
  }

  function showChartTooltip(point, wrapW, wrapH) {
    const dom = state.dom;
    if (!dom || !point) {
      return;
    }
    const it = point.item;
    const tip = dom.tooltip;

    const addRow = (k, v) => {
      const row = el('div', 'usage-tt-row');
      row.append(el('span', 'usage-tt-key', k), el('span', 'usage-tt-val', v));
      return row;
    };

    const nodes = [
      el('div', 'usage-tt-date', it.date + (it.weekly ? ' 当周' : '')),
      addRow('总 Token', formatCompactInt(it.totalTokens)),
      addRow('API 估算', estimate(it)),
      addRow('计量记录数', formatFullInt(it.calls)),
      addRow('缓存读取', formatCompactInt(it.cacheRead)),
      addRow('输出(含推理)', formatCompactInt(it.output))
    ];
    if (it.reasoning > 0) {
      nodes.push(addRow('其中推理', formatCompactInt(it.reasoning)));
    }
    tip.replaceChildren(...nodes);
    tip.hidden = false;

    const tw = tip.offsetWidth || 196;
    const th = tip.offsetHeight || 130;
    let left = point.x + 14;
    if (left + tw > wrapW - 8) {
      left = Math.max(8, point.x - tw - 14);
    }
    const anchorY = state.metric === 'cost' ? point.yCost ?? wrapH / 2 : point.yTok;
    let top = anchorY - th / 2;
    top = Math.max(8, Math.min(top, wrapH - th - 8));
    tip.style.transform = 'translate3d(' + Math.round(left) + 'px, ' + Math.round(top) + 'px, 0)';
  }

  /* ========================================================================
     成本细分弹窗（支持全局汇总与任意行级钻取）
     ======================================================================== */

  function openCostModal(record, triggerEl) {
    const dom = state.dom;
    if (!dom) {
      return;
    }
    const targetRows = record ? record.rows : state.filteredRows;
    if (!targetRows || targetRows.length === 0) {
      return;
    }

    state.modalOpen = true;
    state.modalTriggerEl = triggerEl || document.activeElement;
    state.modalContext = record || null;

    const sum = summarizeRows(targetRows);

    // 标题与副标题
    if (record) {
      dom.modalTitle.textContent = record.label;
      const parts = [];
      if (record.subLabel && record.subLabel !== record.label) {
        parts.push(record.subLabel);
      }
      if (record.dateRange) {
        parts.push(record.dateRange);
      }
      parts.push(formatFullInt(sum.calls) + ' 条计量记录');
      dom.modalSubtitle.textContent = parts.join(' · ');
    } else {
      dom.modalTitle.textContent = 'API 成本细分';
      const srcLabel = state.source === 'all' ? '全部来源' : formatSourceLabel(state.source);
      const dateDesc = (state.dateStart || state.dateEnd)
        ? ((state.dateStart || '起始') + ' ~ ' + (state.dateEnd || '至今'))
        : '全部日期';
      dom.modalSubtitle.textContent = srcLabel + ' · ' + dateDesc;
    }

    // 3 项汇总卡
    const makeMetric = (label, value, sub, copper) => {
      const card = el('div', 'usage-modal-metric');
      card.append(
        el('span', 'usage-modal-metric-label', label),
        el('span', 'usage-modal-metric-val' + (copper ? ' is-copper' : ''), value),
        el('span', 'usage-modal-metric-sub', sub)
      );
      return card;
    };

    const costPrefix = sum.approximateCount > 0 ? '~' : '';
    const costSub = sum.unpricedCount > 0
      ? formatFullInt(sum.unpricedCount) + ' Token 缺少单价'
      : (sum.approximateCount > 0 ? '含估算值' : '已按快照计价');

    dom.modalSummary.replaceChildren(
      makeMetric('API 估值', costPrefix + estimate(sum), costSub, true),
      makeMetric('综合单价', sum.blendedPerMillion === null ? '暂无估值' : formatUsd(sum.blendedPerMillion, false),
        sum.unpricedCount ? '每百万已计价 Token' : '每百万 Token', false),
      makeMetric('每条记录均值', sum.avgCostPerCall === null ? '暂无估值' : formatUsd(sum.avgCostPerCall, false),
        sum.unpricedCount ? '含缺价项，无法计算' : formatCompactInt(sum.avgTokensPerCall) + ' Token / 条', false)
    );

    // 计费维度细分列表
    const singleModelPricing = (record && state.view === 'models')
      ? lookupModelPricing(record.label, record.sourcesList[0] || '')
      : null;

    if (singleModelPricing) {
      dom.modalPricingNote.textContent =
        '单价 $/1M：新 ' + singleModelPricing.fresh.toFixed(2) +
        ' · 读 ' + singleModelPricing.cacheRead.toFixed(2) +
        ' · 出 ' + singleModelPricing.output.toFixed(2);
    } else if (sum.hasChargeBreakdown) {
      dom.modalPricingNote.textContent = sum.chargeExact ? '按快照分项计费' : '按模型单价分摊';
    } else {
      dom.modalPricingNote.textContent = 'Output 已包含 Reasoning';
    }

    const totalTok = Math.max(sum.totalTokens, 1);
    const chargeDefs = [
      {
        name: '新输入 (Fresh)',
        color: 'var(--u-tok-fresh)',
        tokens: sum.fresh,
        cost: sum.hasChargeBreakdown ? sum.chargeFresh : null
      },
      {
        name: '缓存读取 (Cache Read)',
        color: 'var(--u-tok-cache-read)',
        tokens: sum.cacheRead,
        cost: sum.hasChargeBreakdown ? sum.chargeCacheRead : null
      },
      {
        name: '缓存写入 (Cache Write)',
        color: 'var(--u-tok-cache-write)',
        tokens: sum.cacheWrite,
        cost: sum.hasChargeBreakdown ? sum.chargeCacheWrite : null
      },
      {
        name: '输出 (Output 含推理)',
        color: 'var(--u-tok-output)',
        tokens: sum.output,
        cost: sum.hasChargeBreakdown ? sum.chargeOutput : null
      },
      {
        name: '↳ 其中推理 (Reasoning)',
        color: 'var(--u-tok-reasoning)',
        tokens: sum.reasoning,
        cost: null,
        isSub: true
      }
    ];

    const chargeNodes = chargeDefs.map((item, index) => {
      const row = el('div', 'usage-charge-row');
      const left = el('span', 'usage-charge-name');
      const dot = el('span', 'usage-dot');
      dot.style.background = item.color;
      left.append(dot, el('span', '', item.name));

      const ratioText = item.isSub
        ? (sum.output > 0 ? '占输出 ' + formatPercent(sum.reasoningRate) : '0%')
        : formatPercent(item.tokens / totalTok);
      const tokEl = el('span', 'usage-charge-tokens', formatCompactInt(item.tokens) + ' · ' + ratioText);
      tokEl.title = formatFullInt(item.tokens) + ' tokens';

      const missing = sum.missingCharges[index] || 0;
      const costText = item.isSub ? '已计入输出'
        : !item.tokens ? '—'
        : missing >= item.tokens ? '缺价'
        : item.cost === null ? '—'
        : formatUsd(item.cost, false) + (missing ? '（部分）' : '');
      const costEl = el('span', 'usage-charge-cost', costText);
      if (item.isSub || item.cost === null) {
        costEl.style.color = 'var(--u-text-3)';
        costEl.style.fontWeight = '400';
      }

      row.append(left, tokEl, costEl);
      return row;
    });
    dom.modalChargeList.replaceChildren(...chargeNodes);
    const perPlan = new Map();
    for (const row of targetRows) for (const [id, ...counts] of row.priceParts) {
      if (!perPlan.has(id)) perPlan.set(id, [0, 0, 0, 0]);
      counts.forEach((amount, index) => { perPlan.get(id)[index] += amount; });
    }
    const rateItems = [...perPlan].map(([id, counts]) => {
      const plan = state.pricing?.plans?.[id];
      if (!plan) return null;
      const tag = [plan.recordedModel, plan.model && plan.model !== plan.recordedModel && `计价 ${plan.model}`, plan.threshold && `${plan.longContext ? '长' : '标准'}上下文 ${plan.longContext ? '>' : '≤'} ${formatFullInt(plan.threshold)}`, plan.effectiveFrom && `${plan.effectiveFrom} 起`, plan.effectiveBefore && `${plan.effectiveBefore} 前`].filter(Boolean).join(' · ');
      const item = el('li');
      item.append(el('strong', '', tag), el('div', '', ['非缓存输入', '缓存读', '缓存写', '输出'].map((name, index) => `${name} ${formatFullInt(counts[index])} × ${plan.rates[index] === null ? '缺价' : '$' + plan.rates[index] + ' / 百万'}`).join(' · ')));
      return item;
    }).filter(Boolean);
    const rateList = el('ul');
    rateList.append(...rateItems);
    dom.root.querySelector('[data-modal-rates]').replaceChildren(rateList);
    const refs = dom.root.querySelector('[data-price-links]');
    const providers = {
      openai:['OpenAI','developers.openai.com'], google:['Google','ai.google.dev'], anthropic:['Anthropic','platform.claude.com']
    };
    const links = Object.entries(providers).flatMap(([key,[label,host]]) => {
      const href = state.pricing?.sources?.[key];
      if (typeof href !== 'string' || !href.startsWith('https://' + host + '/')) return [];
      const link = el('a', '', label + ' ↗');
      link.href = href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      return [link];
    });
    refs.hidden = links.length === 0;
    refs.replaceChildren(el('span','','价表参考来源'), ...links);

    // 实体分布（模型或项目分布）
    const splitByProject = Boolean(record && state.view === 'models');
    const useCost = sum.cost > 0 && !sum.unpricedCount;
    const splitBuckets = buildTableRecords(targetRows, splitByProject ? 'projects' : 'models', '')
      .sort((a, b) => (useCost ? b.cost - a.cost : 0) || b.totalTokens - a.totalTokens)
      .slice(0, 6);

    dom.modalSplitTitle.textContent = (splitByProject ? '项目' : '模型') + (useCost ? '估值分布' : ' Token 分布');
    dom.modalSplitNote.textContent = splitBuckets.length > 0 ? '前 ' + splitBuckets.length + ' 项' : '';

    if (splitBuckets.length > 0) {
      dom.modalSplitSection.hidden = false;
      const denom = useCost ? sum.cost : Math.max(sum.totalTokens, 1);
      const splitNodes = splitBuckets.map((b) => {
        const item = el('div', 'usage-rank-item');
        const top = el('div', 'usage-rank-top');
        const label = (sum.sources.size > 1 ? formatSourceLabel(b.sourcesList[0]) + ' · ' : '') + b.label;
        const name = el('span', 'usage-rank-name', label);
        name.title = label;
        const share = (useCost ? b.cost : b.totalTokens) / denom;
        const stat = el(
          'span',
          'usage-rank-stat',
          (useCost ? estimate(b) : formatCompactInt(b.totalTokens) + ' Token') + ' · ' + formatPercent(share)
        );
        top.append(name, stat);
        const track = el('div', 'usage-rank-track');
        const fill = el('div', 'usage-rank-fill');
        fill.style.width = Math.max(Math.min(share * 100, 100), share > 0 ? 2.5 : 0).toFixed(1) + '%';
        track.append(fill);
        item.append(top, track);
        return item;
      });
      dom.modalSplitList.replaceChildren(...splitNodes);
    } else {
      dom.modalSplitSection.hidden = true;
    }

    // 数据源扫描摘要（仅全局弹窗展示）
    renderModalSources(dom, !record);

    dom.modalBackdrop.hidden = false;
    window.requestAnimationFrame(() => {
      dom.modalClose.focus();
    });
  }

  function renderModalSources(dom, show) {
    if (!show || !state.sourcesMeta || typeof state.sourcesMeta !== 'object') {
      dom.modalSourcesSection.hidden = true;
      return;
    }
    const keys = Object.keys(state.sourcesMeta);
    if (keys.length === 0) {
      dom.modalSourcesSection.hidden = true;
      return;
    }
    const chips = [];
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      const info = state.sourcesMeta[k];
      const chip = el('div', 'usage-source-chip');
      const dot = el('span', 'usage-dot');
      dot.style.background = k === 'codex' ? 'var(--u-src-codex)' : (k === 'agy' ? 'var(--u-src-agy)' : 'var(--u-copper)');
      let detail = formatSourceLabel(k);
      if (info && typeof info === 'object') {
        const parts = [];
        if (typeof info.files === 'number') {
          parts.push((info.read ?? 0) + ' / ' + info.files + ' 文件');
        }
        if (typeof info.rows === 'number') {
          parts.push(info.rows + ' 行');
        }
        if (typeof info.sessions === 'number') {
          parts.push(info.sessions + ' 会话');
        }
        if (sourceWarning(info)) parts.push(sourceWarning(info));
        if (parts.length > 0) {
          detail += ' · ' + parts.join(' / ');
        }
      }
      chip.append(dot, el('span', '', detail));
      chips.push(chip);
    }
    dom.modalSources.replaceChildren(...chips);
    dom.modalSourcesSection.hidden = false;
  }

  function closeCostModal() {
    const dom = state.dom;
    if (!dom || !state.modalOpen) {
      return;
    }
    state.modalOpen = false;
    dom.modalBackdrop.hidden = true;
    const target = state.modalTriggerEl;
    state.modalTriggerEl = null;
    if (target && typeof target.focus === 'function' && document.contains(target)) {
      target.focus();
    }
  }

  function onModalKeyDown(ev) {
    const dom = state.dom;
    if (!dom || !state.modalOpen) {
      return;
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      closeCostModal();
      return;
    }
    if (ev.key === 'Tab') {
      const focusables = Array.from(
        dom.modalDialog.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])')
      ).filter((node) => !node.hidden);
      if (focusables.length === 0) {
        ev.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (ev.shiftKey && document.activeElement === first) {
        ev.preventDefault();
        last.focus();
      } else if (!ev.shiftKey && document.activeElement === last) {
        ev.preventDefault();
        first.focus();
      }
    }
  }

  /* ========================================================================
     CSV 导出（UTF-8 BOM + 公式注入防护）
     ======================================================================== */

  function escapeCsvCell(value) {
    if (value === null || value === undefined) {
      return '';
    }
    let str = String(value);
    if (typeof value === 'string' && /^(?:[\t\r\n]|\s*[=+\-@])/.test(str)) {
      str = "'" + str;
    }
    if (/[",\r\n]/.test(str)) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  }

  function exportCurrentCsv() {
    if (state.tableRecords.length === 0) {
      return;
    }
    const headers = [
      '维度',
      '名称',
      '标识',
      '日期范围',
      '来源',
      '主模型',
      '项目',
      '会话数',
      '计量记录数',
      '新输入Token',
      '缓存读取Token',
      '缓存写入Token',
      '输出Token(含推理)',
      '推理Token',
      '总Token',
      '缓存命中率',
      'API已计价部分USD',
      '缺少单价 Token',
      '日期精度','WorkBuddy已记录积分','已识别协作阶段','开始日期','结束日期','协作任务标识','执行状态','计价范围'
    ];

    const lines = [headers.map(escapeCsvCell).join(',')];
    for (let i = 0; i < state.tableRecords.length; i += 1) {
      const rec = state.tableRecords[i];
      const row = [
        VIEW_TITLES[state.view] || state.view,
        rec.label,
        rec.key,
        rec.dateRange,
        rec.sourcesList.map(formatSourceLabel).join('/'),
        rec.topModel,
        rec.primaryProject,
        rec.sessionCount,
        rec.calls,
        rec.fresh,
        rec.cacheRead,
        rec.cacheWrite,
        rec.output,
        rec.reasoning,
        rec.totalTokens,
        (rec.cacheRate * 100).toFixed(2) + '%',
        rec.totalTokens&&rec.unpricedCount>=rec.totalTokens?'':rec.cost.toFixed(10),
        rec.unpricedCount,
        rec.approximate ? '含估算日期' : '按日志日期',
        rec.rows.some(r=>Number.isFinite(r.credits))?rec.rows.reduce((n,r)=>n+(r.credits||0),0).toFixed(4):'',
        [...new Set(rec.rows.map(r=>ownership(r).entry?.role || ownership(r).label))].join('/'),
        rec.firstDate,
        rec.lastDate,
        [...new Set(rec.rows.map(r=>ownership(r).entry?.task).filter(Boolean))].join('/'),
        [...new Set(rec.rows.map(r=>ownership(r).entry).filter(Boolean).map(entry=>runStatus(entry.status)))].join('/'),
        rec.unpricedCount >= rec.totalTokens ? '缺价' : rec.unpricedCount ? '部分计价' : '全部计价'
      ];
      lines.push(row.map(escapeCsvCell).join(','));
    }

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const stamp = localDay(new Date());
    link.href = url;
    link.download = 'usage-' + state.view + '-' + stamp + '.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /* ========================================================================
     全局事件与键盘快捷键
     ======================================================================== */

  function onGlobalKeyDown(ev) {
    if (!state.dom || !isWorkspaceVisible()) {
      return;
    }
    if (state.modalOpen) {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        closeCostModal();
      }
      return;
    }
    if (ev.ctrlKey || ev.metaKey || ev.altKey) {
      return;
    }
    const target = ev.target;
    if (ev.key === 'Escape' && !ev.defaultPrevented && !ev.isComposing && !ev.repeat) {
      const filters = document.getElementById('meter-filters');
      const toggle = document.getElementById('meter-more');
      if (!filters.hidden && (filters.contains(target) || target === toggle)) {
        ev.preventDefault();
        meterFilters(false);
        toggle.focus();
      }
      return;
    }
    const tag = target && target.tagName ? target.tagName.toUpperCase() : '';
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (target && target.isContentEditable);

    if (ev.key === '/' && !isTyping) {
      ev.preventDefault();
      state.dom.searchInput.focus();
      state.dom.searchInput.select();
    } else if ((ev.key === 'r' || ev.key === 'R') && !isTyping) {
      ev.preventDefault();
      triggerRefresh();
    } else if ((ev.key === 't' || ev.key === 'T') && !isTyping) {
      ev.preventDefault();
      toggleTheme();
    }
  }

  function onUsageWorkspaceOpen() {
    const dom = bindDom();
    if (!dom) {
      return;
    }
    if (!state.loading) {
      fetchUsageData({silent:state.hasLoadedOnce});
    } else {
      scheduleChartRender();
    }
  }

  // 监听统一外壳派发的打开事件（核心首次拉取入口）
  document.addEventListener('agent-desk:usage-open', onUsageWorkspaceOpen);
  document.addEventListener('agent-desk:meter-change',()=>{if(state.dom&&isWorkspaceVisible()&&!state.loading)fetchUsageData({silent:true})});
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearPollTimer();
    else if (state.progress.running || state.refreshing) fetchUsageData({ silent: true });
  });
  document.addEventListener('keydown', onGlobalKeyDown);
  window.addEventListener('resize', () => {
    if (state.dom && isWorkspaceVisible()) {
      scheduleChartRender();
    }
  });
  function watchDevicePixels() {
    matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', () => {
      scheduleChartRender();
      watchDevicePixels();
    }, { once: true });
  }
  watchDevicePixels();

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      bindDom();
    });
  } else {
    bindDom();
  }
})();
