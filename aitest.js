/* Accuracy test runner: searches a list of products in LLM-pick and/or agent mode through the real compare page,
   one at a time, saving progress after every product. Handles Claude usage / rate limits by waiting and retrying. */
'use strict';

const $ = (s) => document.querySelector(s);
const { el, num, usd, dur } = PCAI;
const KEY = 'aitest';
const RESULTS_FILE = 'ai-test-results.json';
const STATUS_FILE = 'ai-test-status.json';
const LIMIT_RE = /usage limit|limit reached|hit your limit|rate.?limit|\b429\b|\b529\b|overloaded|too many requests|quota|resets? (at )?\d/i;
const FATAL_RE = /credit balance|billing|not (signed|logged) in|log ?in|authenticat|invalid api key|account.*(disabled|suspended)/i;
const BACKOFF_MIN = [2, 5, 10, 20, 30, 60];
const MAX_LIMIT_RETRIES = 8;
const TIMEOUT = { llm: 5 * 60e3, agent: 10 * 60e3 };
const BACKOFF_SCALE = Number(new URLSearchParams(location.search).get('backoffScale')) || 1;   // tests only

const PRODUCTS_5 = "Sparx Men Sandals | Footwear\nAurelia Women Kurta | Fashion\nAmerican Tourister Backpack | Bags\nLavie Women Handbag | Bags\nPlum Green Tea Face Wash | Beauty";
// the 50-product baseline set used for the 8 Dec accuracy test
const PRODUCTS_50 = "Samsung Galaxy S24 FE | Electronics\nApple AirPods Pro 2 | Electronics\nOnePlus 12R | Electronics\nRealme Narzo 70 Pro 5G | Electronics\nboAt Wave Call 2 | Electronics\nSony WH-1000XM5 | Electronics\nAmazfit Bip 5 | Electronics\nLogitech K380 Keyboard | Electronics\nSamsung 25W Travel Adapter | Electronics\nKindle Paperwhite | Electronics\nCanon PG-47 Ink Cartridge | Electronics\nTP-Link Archer C6 Router | Electronics\nPhilips GC1905 Steam Iron | Home & Kitchen\nBajaj Rex 500W Mixer Grinder | Home & Kitchen\nPrestige PIC 20 Induction Cooktop | Home & Kitchen\nMilton Duo DLX 1000 Bottle | Home & Kitchen\nCello Opalware Dinner Set | Home & Kitchen\nHawkins Contura Pressure Cooker 3 Litre | Home & Kitchen\nPigeon Non Stick Tawa | Home & Kitchen\nWipro 9W LED Bulb | Home & Kitchen\nSignoraware Lunch Box | Home & Kitchen\nGodrej Aer Pocket Air Freshener | Home & Kitchen\nWrangler Men Regular Fit Jeans | Fashion\nPeter England Men Formal Trousers | Fashion\nVan Heusen Men Formal Shirt | Fashion\nJockey Men Briefs Pack of 3 | Fashion\nWoodland Men Leather Boots | Footwear\nCampus Men Running Shoes | Footwear\nSparx Men Sandals | Footwear\nRed Tape Men Sneakers | Footwear\nLibas Women Kurta Set | Fashion\nRoadster Men Denim Jacket | Fashion\nHRX Men Track Pants | Fashion\nAurelia Women Kurta | Fashion\nCasio A158WA Watch | Accessories\nSonata Men Analog Watch | Accessories\nAmerican Tourister Backpack | Bags\nSafari Pentagon 65 cm Trolley Bag | Bags\nLavie Women Handbag | Bags\nCetaphil Gentle Skin Cleanser 125ml | Beauty\nDove Intense Repair Shampoo 340ml | Beauty\nPlum Green Tea Face Wash | Beauty\nMaybelline Colossal Kajal | Beauty\nGillette Mach3 Razor | Personal care\nPark Avenue Voyage Deodorant | Personal care\nIkigai Book | Books\nRich Dad Poor Dad Book | Books\nLEGO Classic 10696 | Toys\nKore PVC Dumbbells 5kg | Sports\nParker Vector Pen | Stationery";

let T = null;           // persisted test state
let bridge = null;      // helper connection: keep-awake + saving files
let looping = false;
let ticker = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ state
async function load() { T = (await chrome.storage.local.get(KEY))[KEY] || null; }
async function persist() { await chrome.storage.local.set({ [KEY]: T }); }

function parseProducts(text) {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [q, cat] = l.split('|').map((x) => x.trim());
    return { q, cat: cat || '' };
  }).filter((p) => p.q);
}

function newTest() {
  const products = parseProducts($('#products').value);
  const modes = [];
  if ($('#mLlm').checked) modes.push('llm');
  if ($('#mAgent').checked) modes.push('agent');
  const agentN = Math.max(1, parseInt($('#agentN').value, 10) || products.length);
  // v2: LLM pick can run on several models; each product goes through every model before the next product
  const models = $('#llmModels').value.split(',').map((x) => x.trim()).filter((x) => /^[a-z0-9.-]+$/i.test(x));
  const plan = [];
  for (const mode of modes) {
    products.forEach((p, i) => {
      if (mode === 'llm') (models.length ? models : [null]).forEach((model) => plan.push({ i, mode, model }));
      else if (i < agentN) plan.push({ i, mode });
    });
  }
  return {
    id: 't' + Date.now().toString(36), createdAt: Date.now(), products, plan, next: 0, results: [], rulesFirst: $('#rulesFirst').checked,
    delayS: Math.max(0, parseFloat($('#delay').value) || 0), budgetUsd: parseFloat($('#budget').value) || 10,
    running: false, waitUntil: 0, attempts: 0, limitWaits: 0, stopReason: null, events: []
  };
}

const groupOf = (r) => (r.mode === 'llm' ? 'llm:' + (r.requestedModel || r.model || '?') : 'agent');
const blank = () => ({ sites: 0, byRules: 0, n: 0, ok: 0, tokens: 0, cost: 0, ms: 0, checked: 0, valid1: 0, valid: 0, retried: 0, ttft: 0, ttftN: 0 });

function totals() {
  const t = { llm: blank(), agent: blank(), groups: {} };
  for (const r of T.results) {
    for (const m of [t[r.mode], t.groups[groupOf(r)] || (t.groups[groupOf(r)] = blank())]) {
      m.n += 1;
      if (r.status === 'ok') m.ok += 1;
      if (r.usage) { m.tokens += r.usage.total || 0; m.cost += r.usage.costUsd || 0; }
      m.ms += r.durationMs || 0;
      for (const s of Object.values(r.sites || {})) { if (s.onPage) m.sites += 1; if (s.byRules) m.byRules += 1; }
      const v = r.validation;
      if (v && v.length) {
        m.checked += 1;
        if (v[0].ok) m.valid1 += 1;
        if (v[v.length - 1].ok) m.valid += 1;
        if (v.length > 1) m.retried += 1;
        if (v[0].ttftMs != null) { m.ttft += v[0].ttftMs; m.ttftN += 1; }
      }
    }
  }
  t.cost = t.llm.cost + t.agent.cost;
  t.tokens = t.llm.tokens + t.agent.tokens;
  return t;
}

function note(text) {
  T.events.push({ ts: Date.now(), text });
  T.events = T.events.slice(-200);
}

// ------------------------------------------------------------------ files via the helper
async function ensureBridge() {
  if (bridge && bridge.port) return bridge;
  bridge = new ClaudeBridge();
  try { await bridge.keepAwake(true); } catch (e) { /* helper missing: results stay in the browser */ }
  return bridge;
}

async function saveFiles() {
  const t = totals();
  const status = { id: T.id, running: T.running, next: T.next, total: T.plan.length, waitUntil: T.waitUntil || null,
    stopReason: T.stopReason, costUsd: t.cost, tokens: t.tokens, updated: new Date().toISOString(),
    last: T.results.length ? (({ i, q, mode, status: s, failure }) => ({ i, q, mode, status: s, failure }))(T.results[T.results.length - 1]) : null,
    events: T.events.slice(-8) };
  try {
    const b = await ensureBridge();
    await b.save(STATUS_FILE, JSON.stringify(status, null, 1));
    await b.save(RESULTS_FILE, JSON.stringify(exportData()));
  } catch (e) { /* not fatal */ }
}

function exportData() {
  const m = chrome.runtime.getManifest();
  return { meta: { id: T.id, createdAt: new Date(T.createdAt).toISOString(), extension: m.name + ' ' + m.version,
    settings: T.settings || null, rulesFirst: !!T.rulesFirst, products: T.products.length, planned: T.plan.length, done: T.results.length,
    stopReason: T.stopReason, limitWaits: T.limitWaits, totals: totals() }, products: T.products, results: T.results, events: T.events };
}

// ------------------------------------------------------------------ one search
async function runOne(step) {
  const p = T.products[step.i];
  const token = T.id + '-' + step.i + '-' + step.mode + (step.model ? '-' + step.model : '') + '-' + T.attempts;
  const url = chrome.runtime.getURL('compare.html') + '?q=' + encodeURIComponent(p.q) + '&mode=' + step.mode + '&test=' + token +
    (step.model ? '&model=' + encodeURIComponent(step.model) : '') + (step.mode === 'llm' ? '&rf=' + (T.rulesFirst ? 1 : 0) : '');
  const me = await chrome.tabs.getCurrent();
  const tab = await chrome.tabs.create({ url, active: false, windowId: me && me.windowId });
  const key = 'pcaiTest:' + token;
  // Event-driven wait: timers in a hidden tab can be throttled to once a minute, storage/tab events are not.
  let rec = await new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      chrome.storage.onChanged.removeListener(onStore);
      chrome.tabs.onRemoved.removeListener(onGone);
      clearTimeout(timer); clearInterval(pauseCheck);
      resolve(v);
    };
    const onStore = (c, area) => { if (area === 'local' && c[key] && c[key].newValue) finish(c[key].newValue); };
    const onGone = (id) => { if (id === tab.id) setTimeout(() => chrome.storage.local.get(key).then((o) => finish(o[key] || { status: 'error', failure: 'The compare tab was closed.' })), 300); };
    const timer = setTimeout(() => finish(null), TIMEOUT[step.mode]);
    const pauseCheck = setInterval(() => { if (!looping) finish({ status: 'paused' }); }, 2000);
    chrome.storage.onChanged.addListener(onStore);
    chrome.tabs.onRemoved.addListener(onGone);
    chrome.storage.local.get(key).then((o) => { if (o[key]) finish(o[key]); });
  });
  await chrome.tabs.remove(tab.id).catch(() => {});
  await chrome.storage.local.remove(key);
  if (!rec) rec = { status: 'timeout', failure: 'No result within ' + Math.round(TIMEOUT[step.mode] / 60000) + ' minutes.' };
  return Object.assign({ i: step.i, q: p.q, cat: p.cat, mode: step.mode, requestedModel: step.model || null, attempt: T.attempts, at: new Date().toISOString() }, rec);
}

/** When to try again after a usage/rate limit: the reset time Claude reported, else a growing back-off. */
function retryAt(failure, attempt) {
  const s = String(failure || '');
  const epoch = s.match(/\|(\d{10})\b/);
  if (epoch) return Math.min(Number(epoch[1]) * 1000 + 60e3, Date.now() + 6 * 3600e3);
  const m = s.match(/resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (m) {
    let h = Number(m[1]) % 12;
    if (m[3] && m[3].toLowerCase() === 'pm') h += 12;
    if (!m[3]) h = Number(m[1]);
    const d = new Date();
    d.setHours(h, Number(m[2] || 0), 0, 0);
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    return Math.min(d.getTime() + 60e3, Date.now() + 6 * 3600e3);
  }
  return Date.now() + BACKOFF_MIN[Math.min(attempt - 1, BACKOFF_MIN.length - 1)] * 60e3 * BACKOFF_SCALE;
}

// ------------------------------------------------------------------ main loop
const PAGE_ID = Math.random().toString(36).slice(2);
async function lockHeld() {
  const { aitestLock } = await chrome.storage.local.get('aitestLock');
  return aitestLock && aitestLock.page !== PAGE_ID && Date.now() - aitestLock.ts < 45e3;
}
const touchLock = () => chrome.storage.local.set({ aitestLock: { page: PAGE_ID, ts: Date.now() } });

async function loop() {
  if (looping) return;
  if (await lockHeld()) { setStatus('This test is already running in another tab.', 'wait'); return; }
  looping = true;
  await touchLock();
  const lockTimer = setInterval(touchLock, 15e3);
  T.running = true;
  T.stopReason = null;
  if (!T.settings) {
    const s = await PCAI.getSettings();
    T.settings = { llmModel: s.llmModel, agentModel: s.agentModel, llmMaxTurns: s.llmMaxTurns, agentMaxTurns: s.agentMaxTurns,
      llmBudgetUsd: s.llmBudgetUsd, agentBudgetUsd: s.agentBudgetUsd, listingsPerSite: s.listingsPerSite, sites: s.sites,
      jsonMode: s.jsonMode, streamReply: s.streamReply };
  }
  await persist();
  await ensureBridge();
  render();
  let helperFails = 0;
  while (looping && T.next < T.plan.length) {
    if (T.waitUntil && Date.now() < T.waitUntil) { await sleep(1000); continue; }
    if (T.waitUntil) { T.waitUntil = 0; await persist(); }
    if (totals().cost >= T.budgetUsd) { T.stopReason = 'Test budget of ' + usd(T.budgetUsd) + ' reached.'; break; }
    const step = T.plan[T.next];
    setStatus('Running ' + (T.next + 1) + ' of ' + T.plan.length + ': ' + T.products[step.i].q + ' (' + (step.mode === 'llm' ? 'LLM pick' + (step.model ? ' · ' + step.model : '') : 'Agent') + ')');
    const rec = await runOne(step);
    if (rec.status === 'paused') break;
    const failure = rec.failure || '';
    if (rec.status !== 'ok' && FATAL_RE.test(failure)) {
      T.stopReason = 'Stopped: ' + failure.slice(0, 200);
      note(T.stopReason);
      break;
    }
    if (rec.status === 'helper_error') {
      helperFails += 1;
      note('Helper problem: ' + failure.slice(0, 160));
      if (helperFails >= 3) { T.stopReason = 'The local helper is not answering: ' + failure.slice(0, 200); break; }
      T.waitUntil = Date.now() + 30e3;
      await persist(); await saveFiles(); render();
      continue;
    }
    helperFails = 0;
    if (rec.status !== 'ok' && LIMIT_RE.test(failure) && T.attempts < MAX_LIMIT_RETRIES) {
      T.attempts += 1;
      T.limitWaits += 1;
      T.waitUntil = retryAt(failure, T.attempts);
      note('Limit hit on "' + rec.q + '" (' + rec.mode + '): ' + failure.slice(0, 160) + ' – retrying at ' + new Date(T.waitUntil).toLocaleTimeString());
      await persist(); await saveFiles(); render();
      continue;
    }
    T.results.push(rec);
    T.next += 1;
    T.attempts = 0;
    await persist();
    await saveFiles();
    render();
    if (T.delayS && T.next < T.plan.length) await sleep(T.delayS * 1000);
  }
  const finished = T.next >= T.plan.length;
  T.running = false;
  looping = false;
  clearInterval(lockTimer);
  await chrome.storage.local.remove('aitestLock');
  if (finished) note('Test finished.');
  if (finished && T.demo) chrome.tabs.create({ url: 'usage.html', active: true }).catch(() => {});
  await persist();
  await saveFiles();
  try { await bridge.keepAwake(false); } catch (e) { /* ignore */ }
  render();
}

// ------------------------------------------------------------------ view
function setStatus(text, cls) {
  const s = $('#status');
  s.className = 'statusline' + (cls ? ' ' + cls : '');
  s.textContent = text;
}

const STATUS = { ok: ['Done', ''], error: ['Error', 'bad'], cancelled: ['Stopped', 'mid'], max_turns: ['Turn limit', 'mid'],
  budget: ['Budget', 'mid'], timeout: ['Timeout', 'bad'], helper_error: ['Helper', 'bad'], no_listings: ['No listings', 'mid'] };

function siteCell(r, site) {
  const s = r.sites && r.sites[site];
  if (!s) return el('td', { class: 's', text: '—' });
  const main = s.status === 'found' ? '₹' + Number(s.price).toLocaleString('en-IN') : s.status.replace('_', ' ');
  return el('td', { class: 's', title: s.title || s.reason || '' }, main, el('span', { class: 't', text: s.title || '' }));
}

function jsonCell(r) {
  const v = r.validation;
  if (!v || !v.length) return el('td', { class: 's', text: '—' });
  const last = v[v.length - 1];
  const text = v[0].ok ? '✓ first try' : last.ok ? '↻ valid after retry' : '✗ invalid';
  return el('td', { class: 's', title: v.filter((x) => !x.ok).map((x) => 'Reply ' + x.attempt + ': ' + x.errors.join('; ')).join('\n') }, text);
}

function render() {
  if (!T) { $('#state').textContent = 'Idle'; return; }
  const t = totals();
  const st = $('#state');
  st.className = 'state' + (T.running ? ' run' : T.next >= T.plan.length ? ' ok' : '');
  st.textContent = T.running ? (T.waitUntil > Date.now() ? 'Waiting for limit' : 'Running') : T.next >= T.plan.length ? 'Finished' : 'Paused';
  const tiles = $('#tiles');
  tiles.textContent = '';
  const tile = (h, b, p) => tiles.append(el('div', { class: 'tile' }, el('h4', { text: h }), el('b', { text: b }), el('p', { text: p })));
  tile('Progress', T.next + ' / ' + T.plan.length, T.products.length + ' products · ' + T.limitWaits + ' limit waits');
  const pct = (a, b) => (b ? Math.round(1000 * a / b) / 10 + '%' : '—');
  for (const [g, m] of Object.entries(t.groups)) {
    if (!g.startsWith('llm:')) continue;
    tile('LLM pick · ' + g.slice(4), m.n ? usd(m.cost / m.n) + ' / search' : '—',
      m.n + ' done · ' + m.ok + ' ok · valid JSON ' + pct(m.valid1, m.checked) + ' first try, ' + pct(m.valid, m.checked) + ' after retry · ' +
      dur(m.n ? m.ms / m.n : null) + (m.ttftN ? ' · first words ' + dur(m.ttft / m.ttftN) : '') +
      (m.byRules ? ' · Rules answered ' + pct(m.byRules, m.sites) + ' of sites' : ''));
  }
  tile('Agent', t.agent.n ? usd(t.agent.cost / t.agent.n) + ' / search' : '—',
    t.agent.n + ' done · ' + t.agent.ok + ' ok · ' + num(t.agent.n ? t.agent.tokens / t.agent.n : 0) + ' tokens · ' + dur(t.agent.n ? t.agent.ms / t.agent.n : null));
  tile('Spent', usd(t.cost), num(t.tokens) + ' tokens · stops at ' + usd(T.budgetUsd));
  if (T.waitUntil > Date.now()) setStatus('Claude limit reached – waiting until ' + new Date(T.waitUntil).toLocaleTimeString() + ', then retrying.', 'wait');
  else if (!T.running && T.stopReason) setStatus(T.stopReason, 'err');
  else if (!T.running && T.next >= T.plan.length) setStatus('Finished: results saved to test-results/' + RESULTS_FILE + ' (or use Export JSON).');
  else if (!T.running) setStatus('Paused at ' + T.next + ' of ' + T.plan.length + '. Press Resume to continue.');
  const tb = $('#tbl tbody');
  tb.textContent = '';
  for (const r of T.results.slice().reverse().slice(0, 300)) {
    const [label, cls] = STATUS[r.status] || [r.status, 'mid'];
    tb.append(el('tr', { title: r.failure || '' }, el('td', { text: r.i + 1 }), el('td', { class: 'q', title: r.q, text: r.q }),
      el('td', { text: r.mode === 'llm' ? 'LLM · ' + (r.requestedModel || r.model || '') : 'Agent' }), el('td', null, el('span', { class: 'st ' + cls, text: label })),
      jsonCell(r),
      siteCell(r, 'flipkart'), siteCell(r, 'myntra'), siteCell(r, 'meesho'), siteCell(r, 'ajio'),
      el('td', { class: 'n', text: r.usage ? num(r.usage.total) : '—' }), el('td', { class: 'n', text: r.usage ? usd(r.usage.costUsd) : '—' }),
      el('td', { class: 'n', text: dur(r.durationMs) })));
  }
  $('#count').textContent = T.results.length + ' searches recorded';
  $('#resume').disabled = T.running || T.next >= T.plan.length;
  $('#pause').disabled = !T.running;
}

// ------------------------------------------------------------------ buttons
$('#start').addEventListener('click', async () => {
  if (looping) return;
  if (T && T.results.length && T.next < T.plan.length && !confirm('Discard the unfinished test and start a new one?')) return;
  T = newTest();
  if (!T.plan.length) { setStatus('Choose at least one mode and one product.', 'err'); return; }
  await persist();
  loop();
});
// Demo for the assignment video: everything the assignment asks to show, started by one click.
$('#demo').addEventListener('click', async () => {
  if (looping) return;
  const me = await chrome.tabs.getCurrent();
  const runs = async () => ((await chrome.storage.local.get('usageLog')).usageLog || []).length;
  const steps = [['Sparx Men Sandals', ''], ['American Tourister Backpack', '&demo=retry']];
  for (let i = 0; i < steps.length; i++) {
    const [q, extra] = steps[i];
    setStatus('Demo step ' + (i + 1) + ' of 4: LLM pick on Haiku for “' + q + '”' + (extra ? ' (first reply spoiled on purpose to show the retry)' : ''));
    const n0 = await runs();
    await chrome.tabs.create({ url: 'compare.html?q=' + encodeURIComponent(q) + '&mode=llm&model=haiku&rf=0' + extra, active: true, windowId: me.windowId });
    for (let s = 0; s < 150 && (await runs()) <= n0; s++) await sleep(1000);
    await sleep(8000);                      // time to read the result on screen
  }
  await chrome.tabs.update(me.id, { active: true });
  setStatus('Demo step 3 of 4: the 5-product test on Haiku and Sonnet');
  $('#products').value = PRODUCTS_5; $('#agentN').value = 5;
  $('#mLlm').checked = true; $('#mAgent').checked = false; $('#rulesFirst').checked = false;
  $('#llmModels').value = 'haiku, sonnet';
  T = newTest();
  T.demo = true;                            // opens the usage page (step 4) when the test finishes
  await persist();
  loop();
});
$('#load50').addEventListener('click', () => { $('#products').value = PRODUCTS_50; $('#agentN').value = 50; });
$('#load5').addEventListener('click', () => { $('#products').value = PRODUCTS_5; $('#agentN').value = 5; });
$('#resume').addEventListener('click', () => { if (T && !looping) loop(); });
$('#pause').addEventListener('click', async () => {
  looping = false;
  T.running = false;
  note('Paused by user.');
  await persist(); render();
});
$('#export').addEventListener('click', () => {
  if (!T) return;
  const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify(exportData(), null, 1)], { type: 'application/json' })), download: 'price-compare-ai-test-' + T.id + '.json' });
  document.body.append(a); a.click(); a.remove();
});

(async () => {
  await load();
  if (T) {
    $('#products').value = T.products.map((p) => p.q + (p.cat ? ' | ' + p.cat : '')).join('\n');
    $('#budget').value = T.budgetUsd;
    $('#delay').value = T.delayS;
  }
  render();
  ticker = setInterval(() => { if (T && T.waitUntil > Date.now()) render(); }, 5000);
  const qp = new URLSearchParams(location.search);
  const auto = qp.get('autorun');
  if (qp.get('models')) $('#llmModels').value = qp.get('models');           // e.g. ?autorun=new&models=haiku,gemini-flash-latest
  if (qp.get('set') === '50') { $('#products').value = PRODUCTS_50; $('#agentN').value = 50; }
  if (auto === 'new' || (auto && !T)) { T = newTest(); await persist(); loop(); }
  else if (auto && T && T.next < T.plan.length) loop();
  else if (T && T.running) loop();           // the page was reloaded or the browser restarted mid-test
})();
