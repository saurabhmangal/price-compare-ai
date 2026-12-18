/* Settings, number formatting and the usage ledger (tokens + cost of every Claude run). Used by every page. */
(function (root) {
  'use strict';

  const DEFAULTS = {
    sites: { flipkart: true, myntra: true, meesho: true, ajio: true },
    mode: 'llm',                 // 'llm' = extension reads the pages, Claude picks; 'agent' = Claude drives the searches
    llmModel: 'haiku', agentModel: 'sonnet',
    llmMaxTurns: 4, agentMaxTurns: 16,
    llmBudgetUsd: 0.10, agentBudgetUsd: 0.75,   // hard cap per search, passed to --max-budget-usd
    dailyBudgetUsd: 2.00,                       // 0 = no daily limit
    listingsPerSite: 25,
    usdToInr: 95,
    keepTabs: false,
    isolate: true,               // --setting-sources project in an empty folder: skip your hooks, plugins, CLAUDE.md
    bare: false,                 // --bare: fastest, but needs ANTHROPIC_API_KEY
    claudePath: '',
    // v2
    jsonMode: 'text',            // 'text' = Claude writes JSON as text (streams live, checked by the extension); 'cli' = --json-schema
    streamReply: true,           // --include-partial-messages: show the reply while it arrives
    testBreakFirstReply: false,  // demo/test only: spoil the first reply so the validator rejects it and the retry runs
    // v2.1
    rulesFirst: true,            // LLM pick: take the Rules answer where Rules is sure, ask Claude only about the other sites
    cheapestSeller: true,        // show a cheaper listing of exactly the same product on the same site, if there is one
    // v2.2: how LLM pick reaches the model
    provider: 'cli',             // 'cli' = Claude Code on this computer (local helper); 'anthropic' / 'gemini' = your own API key
    anthropicApiKey: '', geminiApiKey: '',   // kept in chrome.storage.local on this computer only
    geminiModelName: 'gemini-4-hydrogen', geminiEndpoint: 'interactions',
    geminiPriceIn: 1.5, geminiPriceOut: 7.5,   // USD per million tokens, for the cost estimate; check Google's price page
    apiBaseUrl: ''               // tests only: send API calls to a stand-in server
  };

  const MODELS = [
    { id: 'haiku', label: 'Haiku – fastest, cheapest' },
    { id: 'sonnet', label: 'Sonnet – balanced' },
    { id: 'opus', label: 'Opus – most capable, costly' }
  ];

  async function getSettings() {
    const { settings } = await chrome.storage.local.get('settings');
    const s = Object.assign({}, DEFAULTS, settings || {});
    s.sites = Object.assign({}, DEFAULTS.sites, (settings && settings.sites) || {});
    return s;
  }

  async function saveSettings(patch) {
    const cur = await getSettings();
    const next = Object.assign(cur, patch);
    await chrome.storage.local.set({ settings: next });
    return next;
  }

  // ------------------------------------------------------------------ formatting
  const inrFmt = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0 });
  const num = (n) => (n == null ? '—' : Math.round(n).toLocaleString('en-IN'));
  const inr = (v) => (v == null ? '—' : inrFmt.format(v));
  function usd(v) {
    if (v == null || isNaN(v)) return '—';
    if (v === 0) return '$0';
    if (v < 0.01) return '$' + v.toFixed(4);
    if (v < 1) return '$' + v.toFixed(3);
    return '$' + v.toFixed(2);
  }
  function usdInr(v, rate) {
    if (v == null) return '—';
    const r = v * (rate || DEFAULTS.usdToInr);
    return usd(v) + ' (≈ ₹' + (r < 1 ? r.toFixed(2) : r.toFixed(r < 10 ? 2 : 1)) + ')';
  }
  function dur(ms) {
    if (ms == null) return '—';
    const s = ms / 1000;
    return s < 60 ? s.toFixed(1) + ' s' : Math.floor(s / 60) + ' min ' + Math.round(s % 60) + ' s';
  }

  // How the CLI is signed in decides what the cost figure means.
  function costMeaning(auth) {
    const m = String((auth && (auth.authMethod || auth.apiKeySource)) || '').toLowerCase();
    if (!m || m === 'none') return { billed: null, label: 'Estimated cost' };
    if (m.includes('key') || m.includes('helper') || m.includes('bedrock') || m.includes('vertex') || m.includes('foundry')) {
      return { billed: true, label: 'Estimated cost (billed to your API account)' };
    }
    return { billed: false, label: 'API-equivalent cost (your Claude plan covers it; not charged per token)' };
  }

  // ------------------------------------------------------------------ usage from a CLI result
  /** Token and cost totals from the CLI's final `result` event (falls back to what streamed in). */
  function usageFromResult(result, live) {
    const u = (result && result.usage) || {};
    const models = {};
    for (const [name, m] of Object.entries((result && result.modelUsage) || {})) {
      models[name] = {
        input: m.inputTokens || 0, output: m.outputTokens || 0,
        cacheRead: m.cacheReadInputTokens || 0, cacheWrite: m.cacheCreationInputTokens || 0, costUsd: m.costUSD || 0
      };
    }
    const sum = (k) => Object.values(models).reduce((a, m) => a + m[k], 0);
    const hasModels = Object.keys(models).length > 0;
    const t = {
      input: hasModels ? sum('input') : (u.input_tokens != null ? u.input_tokens : (live ? live.input : 0)),
      output: hasModels ? sum('output') : (u.output_tokens != null ? u.output_tokens : (live ? live.output : 0)),
      cacheRead: hasModels ? sum('cacheRead') : (u.cache_read_input_tokens || (live ? live.cacheRead : 0)),
      cacheWrite: hasModels ? sum('cacheWrite') : (u.cache_creation_input_tokens || (live ? live.cacheWrite : 0))
    };
    t.total = t.input + t.output + t.cacheRead + t.cacheWrite;
    t.costUsd = result && typeof result.total_cost_usd === 'number' ? result.total_cost_usd : null;
    t.models = models;
    t.turns = result ? result.num_turns : null;
    t.apiMs = result ? result.duration_api_ms : null;
    t.partial = !result;   // no result event: output tokens and cost are unknown
    return t;
  }

  /** Running totals from streamed assistant messages (each API response counted once, by message id). */
  function makeLiveMeter() {
    const seen = new Set();
    const m = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, steps: 0 };
    m.add = (ev) => {
      if (!ev || ev.kind !== 'assistant' || !ev.usage || !ev.id || seen.has(ev.id)) return false;
      seen.add(ev.id);
      m.steps += 1;
      m.input += ev.usage.input_tokens || 0;
      m.cacheRead += ev.usage.cache_read_input_tokens || 0;
      m.cacheWrite += ev.usage.cache_creation_input_tokens || 0;
      m.output += ev.usage.output_tokens || 0;   // a placeholder until the run ends; the result has the real count
      return true;
    };
    return m;
  }

  // ------------------------------------------------------------------ ledger
  const LEDGER_KEY = 'usageLog';
  const LEDGER_MAX = 3000;

  async function ledger() {
    const o = await chrome.storage.local.get(LEDGER_KEY);
    return o[LEDGER_KEY] || [];
  }
  async function addRun(rec) {
    const all = await ledger();
    all.push(Object.assign({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ts: Date.now() }, rec));
    await chrome.storage.local.set({ [LEDGER_KEY]: all.slice(-LEDGER_MAX) });
  }
  async function clearLedger() { await chrome.storage.local.set({ [LEDGER_KEY]: [] }); }

  const startOfDay = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  function totals(runs) {
    const t = { runs: runs.length, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, costUsd: 0, ms: 0 };
    for (const r of runs) {
      for (const k of ['input', 'output', 'cacheRead', 'cacheWrite', 'total']) t[k] += (r.tokens && r.tokens[k]) || 0;
      t.costUsd += r.costUsd || 0;
      t.ms += r.durationMs || 0;
    }
    return t;
  }
  async function spentToday() {
    const since = startOfDay();
    return totals((await ledger()).filter((r) => r.ts >= since)).costUsd;
  }
  /** Average cost of the last n successful runs in a mode (for the estimate shown before a search). */
  async function typicalCost(mode, n = 10) {
    const runs = (await ledger()).filter((r) => r.mode === mode && r.status === 'ok' && r.costUsd != null).slice(-n);
    if (!runs.length) return null;
    return { avg: runs.reduce((a, r) => a + r.costUsd, 0) / runs.length, n: runs.length };
  }
  function toCsv(runs, rate) {
    const head = ['time', 'product', 'mode', 'model', 'status', 'input_tokens', 'output_tokens', 'cache_read_tokens',
      'cache_write_tokens', 'total_tokens', 'cost_usd', 'cost_inr', 'turns', 'tool_calls', 'seconds', 'sites_found', 'auth'];
    const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const rows = runs.map((r) => [new Date(r.ts).toISOString(), r.query, r.mode, r.model, r.status,
      r.tokens && r.tokens.input, r.tokens && r.tokens.output, r.tokens && r.tokens.cacheRead, r.tokens && r.tokens.cacheWrite,
      r.tokens && r.tokens.total, r.costUsd == null ? '' : r.costUsd.toFixed(6),
      r.costUsd == null ? '' : (r.costUsd * (rate || DEFAULTS.usdToInr)).toFixed(4), r.turns, r.toolCalls,
      r.durationMs == null ? '' : (r.durationMs / 1000).toFixed(1), r.found, r.auth].map(q).join(','));
    return [head.join(',')].concat(rows).join('\n');
  }

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else n.setAttribute(k, v);
    }
    for (const k of kids) if (k != null) n.append(k);
    return n;
  }

  root.PCAI = {
    DEFAULTS, MODELS, getSettings, saveSettings,
    num, inr, usd, usdInr, dur, costMeaning,
    usageFromResult, makeLiveMeter,
    ledger, addRun, clearLedger, totals, startOfDay, spentToday, typicalCost, toCsv, el
  };
})(globalThis);
