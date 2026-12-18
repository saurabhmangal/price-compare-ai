/* Compare page: runs one search in LLM mode or agent mode through the local Claude CLI helper,
   shows the matched listing per site, and records tokens and cost. */
'use strict';

const $ = (s, r = document) => r.querySelector(s);
const { el, num, inr, usd, usdInr, dur } = PCAI;
const NAMES = PCPrompts.SITE_NAMES;

const S = {
  query: '', mode: 'llm', settings: null, sites: [], cards: {}, raw: {}, idMap: {}, answer: {}, phase: {},
  tabIds: {}, oldTabs: [], me: null, bridge: null, hello: null, runId: null, live: null, startTs: 0, timer: null,
  toolCalls: 0, searches: {}, opens: 0, counters: {}, finished: false, usage: null, summaryText: '',
  test: null, queries: [], stream: null, validation: [], modelOverride: null
};

// ------------------------------------------------------------------ accuracy-test reporting (aitest.html)
const compactItem = (id, it) => [id, PCPrompts.fullTitle(it).replace(/\s+/g, ' ').slice(0, 160), it.price || null,
  it.available === false ? 0 : 1, String(it.context || '').slice(0, 120), it.url || ''];

async function reportTest(status, failure) {
  if (!S.test) return;
  const sites = {}, listings = {};
  for (const site of S.sites) {
    const a = S.answer[site] || {};
    const raw = S.raw[site] || {};
    const rec = { read: raw.status || null, onPage: (raw.items || []).length, status: a.status || (a.item ? 'found' : (S.answer[site] ? 'not_found' : 'no_answer')),
      id: a.id || null, title: a.item ? PCPrompts.fullTitle(a.item) : null, price: a.item ? a.item.price : null,
      url: a.item ? a.item.url : null, confidence: a.confidence || null, reason: a.reason || null, caveat: a.caveat || null,
      pagePrice: a.page ? a.page.price : null, byRules: !!a.byRules, variantMismatch: a.variantMismatch || null,
      cheaperFrom: a.cheaperFrom || null };
    if (S.mode === 'llm' && typeof PCMatcher !== 'undefined' && raw.items && raw.items.length) {
      const m = PCMatcher.pick(S.query, raw.items);       // rule-based pick on the very same listings, for comparison
      if (m.best) {
        const hit = Object.entries(S.idMap).find(([, v]) => v.site === site && v.item.url === m.best.url);
        rec.rules = { id: hit ? hit[0] : 'r' + m.best.rank, title: PCPrompts.fullTitle(m.best), price: m.best.price, score: m.best.score };
      } else rec.rules = null;
    }
    sites[site] = rec;
    listings[site] = Object.entries(S.idMap).filter(([, v]) => v.site === site).map(([id, v]) => compactItem(id, v.item));
  }
  const u = S.usage;
  const rec = {
    token: S.test, query: S.query, mode: S.mode, status, failure: failure || null,
    model: u && Object.keys(u.models).join(', ') || S.initModel || null,
    usage: u ? { input: u.input, output: u.output, cacheRead: u.cacheRead, cacheWrite: u.cacheWrite, total: u.total,
      costUsd: u.costUsd, turns: u.turns, apiMs: u.apiMs, partial: u.partial } : null,
    durationMs: S.endTs && S.startTs ? S.endTs - S.startTs : null, toolCalls: S.toolCalls, queries: S.queries,
    summary: S.summaryText || null, sites, listings,
    rulesFirst: S.mode === 'llm' ? !!S.rulesFirst : null, claudeSites: S.mode === 'llm' ? (S.claudeSites || []) : null,
    requestedModel: S.mode === 'llm' ? (S.modelOverride || S.settings.llmModel) : null,
    validation: S.mode === 'llm' ? S.validation.map((v) => ({ attempt: v.attempt, ok: v.ok, errors: v.errors.slice(0, 6), ms: v.ms, ttftMs: v.ttftMs })) : null,
    log: [...document.querySelectorAll('#log li')].map((li) => li.innerText.replace(/\s+/g, ' ')).slice(-60)
  };
  await chrome.storage.local.set({ ['pcaiTest:' + S.test]: rec });
}

// ------------------------------------------------------------------ cards
function makeCard(site) {
  const node = $('#cardTpl').content.firstElementChild.cloneNode(true);
  node.style.setProperty('--site', PC_SITES[site].color);
  $('.site', node).textContent = NAMES[site];
  $('.open', node).addEventListener('click', () => {
    const id = S.tabIds[site];
    const url = PC_SITES[site].searchUrl(S.query);
    if (id) chrome.tabs.update(id, { active: true }).catch(() => chrome.tabs.create({ url }));
    else chrome.tabs.create({ url });
  });
  $('#grid').append(node);
  S.cards[site] = node;
  setPhase(site, S.mode === 'rules' ? 'reading' : S.mode === 'llm' ? 'reading' : 'waiting');
}

function setPhase(site, phase, text) {
  S.phase[site] = { phase, text };
  renderCard(site);
}

const discount = (p, m) => (m && p && m > p ? Math.round((1 - p / m) * 100) : null);

function renderCard(site) {
  const node = S.cards[site];
  if (!node) return;
  const body = $('.body', node), st = $('.state', node), visit = $('.visit', node);
  const ph = S.phase[site] || {};
  const raw = S.raw[site];
  const a = S.answer[site];
  body.textContent = '';
  st.className = 'state';
  visit.hidden = true;
  node.classList.remove('best');

  if (!a) {
    const busy = {
      reading: 'Opening ' + NAMES[site] + ' and reading results…',
      waiting: 'Waiting for the agent…',
      searching: ph.text || 'Agent is searching…',
      thinking: ph.text || 'Claude is choosing…'
    }[ph.phase];
    if (busy && !S.finished) {
      st.textContent = ph.phase === 'thinking' ? 'Claude' : 'Working';
      body.append(el('p', { class: 'msg' }, el('span', { class: 'spinner' }), busy));
      return;
    }
    st.classList.add('error');
    st.textContent = 'No answer';
    body.append(el('p', { class: 'msg', text: ph.text || 'Claude did not give an answer for this site.' }));
    return;
  }

  if (a.status === 'blocked' || a.status === 'error') {
    st.classList.add('error');
    st.textContent = a.status === 'blocked' ? 'Blocked' : 'Error';
    body.append(el('p', { class: 'msg', text: a.status === 'blocked'
      ? NAMES[site] + ' showed a verification or access page. Open it, complete the check, then search again.'
      : 'Could not read ' + NAMES[site] + ' (' + (a.note || 'unknown error') + ').' }));
    return;
  }

  if (!a.item) {
    st.classList.add('missing');
    st.textContent = 'Not found';
    const n = raw && raw.items ? raw.items.length : null;
    let msg = 'This item is not available on ' + NAMES[site] + '.';
    if (raw && raw.status === 'no_results') msg = NAMES[site] + ' returned no results for “' + S.query + '”.';
    else if (n) msg += ' None of the ' + n + ' listings is this product.';
    body.append(el('p', { class: 'msg', text: msg }));
    if (a.reason) body.append(el('p', { class: 'why' }, el('b', { text: 'Claude: ' }), a.reason));
    return;
  }

  verifyAnswer(site, a);
  const it = a.item;
  const cheapest = S.cheapest === site;
  st.classList.add(cheapest ? 'cheapest' : excluded(a) ? 'missing' : 'found');
  st.textContent = cheapest ? 'Lowest price' : a.variantMismatch ? 'Different variant' : a.unverified ? 'Brand unverified' : 'Found';
  node.classList.toggle('best', cheapest);
  visit.hidden = false;
  visit.href = it.url;
  const off = discount(it.price, it.mrp);
  const title = PCPrompts.fullTitle(it);
  body.append(
    el('p', { class: 'title', title, text: title }),
    el('div', null, el('span', { class: 'price', text: inr(it.price) }),
      it.mrp && it.mrp > it.price ? el('span', { class: 'mrp', text: inr(it.mrp) }) : null,
      off ? el('span', { class: 'off', text: off + '% off' }) : null),
    el('div', { class: 'meta' },
      el('span', { class: 'conf conf-' + (a.confidence || 'medium'), text: (a.confidence || 'medium') + ' confidence' }),
      it.available === false ? el('span', { text: 'Out of stock' }) : null,
      it.sponsored ? el('span', { text: 'Sponsored' }) : null,
      el('span', { class: 'lid', text: a.id }))
  );
  if (a.reason) body.append(el('p', { class: 'why' }, el('b', { text: S.mode === 'rules' || a.byRules ? 'Rules: ' : 'Claude: ' }), a.reason));
  if (a.cheaperFrom) {
    body.append(el('p', { class: 'note', text: 'Cheaper listing of the same product on ' + NAMES[site] + ': ' + inr(it.price) +
      ' instead of ' + inr(a.cheaperFrom.price) + ' (' + a.cheaperFrom.id + ', the first pick).' }));
  }
  if (a.caveat) body.append(el('p', { class: 'caution', text: 'Heads-up: ' + a.caveat }));
  if (a.page && a.page.price && a.page.price !== it.price) {
    body.append(el('p', { class: 'note', text: 'Product page shows ' + inr(a.page.price) + (a.page.available === false ? ', out of stock' : '') + '.' }));
  }
}

// A pick whose brand appears only in the seller-written product name (URL slug), not the listing title,
// is shown as unverified and never counted as the lowest price.
function verifyBrand(a) {
  if (!a || !a.item || a.brandChecked) return a;
  a.brandChecked = true;
  const bc = PCMatcher.brandCheck(S.query, a.item);
  if (!bc.verified) {
    a.unverified = true;
    a.confidence = 'low';
    const note = 'The brand appears only in the seller\'s product name, not the listing title, so it is not verified. ' +
      'Listings like this are often unbranded. Open the listing before you buy.';
    a.caveat = a.caveat ? a.caveat + ' ' + note : note;
  }
  return a;
}

// v2.1: after any mode picks a listing, check its size / pack / version / colour against the search,
// and if the same site has a cheaper listing of exactly the same product, show that one instead.
function addCaveat(a, text) { a.caveat = a.caveat ? a.caveat + ' ' + text : text; }

function verifyAnswer(site, a) {
  if (!a || !a.item || a.checked) return a;
  a.checked = true;
  verifyBrand(a);
  const vc = PCMatcher.variantCheck(S.query, a.item);
  if (!vc.ok) {
    a.variantMismatch = vc.hard;
    a.confidence = 'low';
    addCaveat(a, 'Different variant: ' + vc.hard.join('; ') + '. Not counted as a match.');
  } else if (vc.soft.length) {
    addCaveat(a, vc.soft.map((x) => x[0].toUpperCase() + x.slice(1)).join('; ') + '.');
  }
  if (!a.unverified && !a.variantMismatch && S.settings.cheapestSeller !== false) cheaperSameProduct(site, a);
  return a;
}

function cheaperSameProduct(site, a) {
  const qa = PCMatcher.analyzeQuery(S.query);
  let best = null;
  for (const [id, v] of Object.entries(S.idMap)) {
    const it = v.item;
    if (v.site !== site || it === a.item || !(it.price > 0) || it.available === false) continue;
    if (it.price >= (best ? best.item.price : a.item.price)) continue;
    if (!PCMatcher.scoreItem(qa, it).isMatch || !PCMatcher.brandCheck(S.query, it).verified) continue;
    if (!PCMatcher.variantCheck(S.query, it).ok || !PCMatcher.sameProduct(S.query, a.item, it)) continue;
    best = { id, item: it, page: v.page };
  }
  if (!best) return;
  a.cheaperFrom = { id: a.id, price: a.item.price, title: PCPrompts.fullTitle(a.item) };
  log(NAMES[site] + ': same product listed cheaper, ' + inr(best.item.price) + ' (' + best.id + ') instead of ' + inr(a.item.price) + ' (' + a.id + ')', 'ok');
  Object.assign(a, { id: best.id, item: best.item, page: best.page });
}

const excluded = (a) => !!(a && (a.unverified || a.variantMismatch));

function updateCheapest() {
  let best = null;
  for (const [site, a] of Object.entries(S.answer)) {
    verifyAnswer(site, a);
    const p = a && a.item && !excluded(a) && a.item.price;
    if (p && (!best || p < best.p)) best = { site, p };
  }
  S.cheapest = best && best.site;
  S.sites.forEach(renderCard);
  renderSummary();
}

function renderSummary(note) {
  const box = $('#summary');
  box.textContent = '';
  if (note) { box.append(...note); return; }
  const found = S.sites.filter((s) => S.answer[s] && S.answer[s].item && S.answer[s].item.price && !excluded(S.answer[s]))
    .map((s) => ({ s, p: S.answer[s].item.price })).sort((a, b) => a.p - b.p);
  const unverified = S.sites.filter((s) => excluded(S.answer[s]) && S.answer[s].item && S.answer[s].item.price);
  if (!S.finished) {
    box.append(el('h2', null, el('span', { class: 'spinner' }), 'Comparing “' + S.query + '”…'),
      el('p', { text: S.mode === 'rules' ? 'Reading the sites, then matching by rules — no AI needed.'
        : S.mode === 'llm' ? 'Reading the sites, then Claude picks the matching listings.'
        : 'Claude is searching the sites in your browser.' }));
    return;
  }
  if (!found.length) {
    box.append(el('h2', { text: 'No matching listing found' }),
      el('p', { text: '“' + S.query + '” was not found on ' + (S.sites.filter((s) => !unverified.includes(s)).map((s) => NAMES[s]).join(', ') || 'any site') + '.' }));
  } else {
    const b = found[0];
    box.append(el('h2', null, 'Lowest price: ', el('span', { class: 'big', text: inr(b.p) }), ' on ' + NAMES[b.s]));
    if (found.length > 1) {
      box.append(el('p', { text: 'Also on: ' + found.slice(1).map((f) => NAMES[f.s] + ' ' + inr(f.p) + ' (+' + inr(f.p - b.p) + ')').join(' · ') }));
    }
    const missing = S.sites.filter((s) => !found.some((f) => f.s === s) && !unverified.includes(s)).map((s) => NAMES[s]);
    if (missing.length) box.append(el('p', { text: 'Not available on ' + missing.join(', ') + '.' }));
  }
  if (unverified.length) {
    box.append(el('p', { class: 'caution', text: 'Not counted: ' + unverified.map((s) => NAMES[s] + ' ' + inr(S.answer[s].item.price) +
      ' (' + (S.answer[s].variantMismatch ? S.answer[s].variantMismatch[0] : 'brand not verified') + ')').join(' · ') + '.' }));
  }
  const sure = S.sites.filter((s) => S.answer[s] && S.answer[s].byRules);
  if (S.mode === 'llm' && sure.length) {
    box.append(el('p', { class: 'note', text: sure.length === S.sites.length ? 'Rules was sure on every site, so Claude was not called.'
      : 'Rules was sure on ' + sure.map((s) => NAMES[s]).join(', ') + ', so only the other sites went to Claude.' }));
  }
  if (S.summaryText) box.append(el('p', { class: 'why' }, el('b', { text: 'Claude: ' }), S.summaryText));
}

// ------------------------------------------------------------------ run panel
function log(text, kind) {
  const t = S.startTs ? ((Date.now() - S.startTs) / 1000).toFixed(1) + 's' : '';
  const li = el('li', { class: kind || '' }, el('time', { text: t }), el('span', { text: text }));
  $('#log').append(li);
  li.scrollIntoView({ block: 'nearest' });
}

function setRunState(text, cls) {
  const st = $('#runState');
  st.className = 'state' + (cls ? ' ' + cls : '');
  st.textContent = text;
}

function renderMeta(extra) {
  const dl = $('#runMeta');
  dl.textContent = '';
  const add = (k, v) => { if (v) dl.append(el('dt', { text: k }), el('dd', { text: v })); };
  add('Mode', S.mode === 'rules' ? 'Rules (pure code matching — no AI)' : S.mode === 'llm' ? 'LLM pick (one Claude call)' : 'Agent (Claude uses browser tools)');
  if (S.mode !== 'rules') {
    add('Model', (extra && extra.model) || (S.mode === 'llm' ? S.settings.llmModel : S.settings.agentModel));
  }
  if (S.hello) {
    const a = S.hello.auth;
    if (S.useApi) add('Connection', (a && /gemini/.test(a.authMethod) ? 'Gemini' : 'Anthropic') + ' API · your key');
    else {
      add('Claude CLI', S.hello.claudeVersion || '—');
      add('Signed in', a ? (a.loggedIn ? 'yes · ' + (a.authMethod || '') : 'no') : '—');
    }
  }
  if (S.mode !== 'rules') {
    add('Limits', (S.mode === 'llm' ? S.settings.llmMaxTurns : S.settings.agentMaxTurns) + ' turns · ' +
      usd(S.mode === 'llm' ? S.settings.llmBudgetUsd : S.settings.agentBudgetUsd) + ' per search');
  }
}

function renderMeter() {
  const rate = S.settings.usdToInr;
  if (S.usage) {
    const u = S.usage;
    $('#mIn').textContent = num(u.input);
    $('#mOut').textContent = u.partial ? '?' : num(u.output);
    $('#mCr').textContent = num(u.cacheRead);
    $('#mCw').textContent = num(u.cacheWrite);
    $('#mTot').textContent = num(u.total) + (u.partial ? ' +' : '');
    $('#mCost').textContent = u.costUsd == null ? 'not reported' : usdInr(u.costUsd, rate);
    $('#mTurns').textContent = u.turns == null ? '—' : u.turns;
  } else if (S.live) {
    const l = S.live;
    $('#mIn').textContent = num(l.input);
    $('#mOut').textContent = l.steps ? '…' : '—';
    $('#mCr').textContent = num(l.cacheRead);
    $('#mCw').textContent = num(l.cacheWrite);
    $('#mTot').textContent = num(l.input + l.cacheRead + l.cacheWrite) + ' +';
    $('#mCost').textContent = 'at the end';
    $('#mTurns').textContent = l.steps || '—';
  }
  if (S.startTs) $('#mTime').textContent = dur((S.endTs || Date.now()) - S.startTs);
  const meaning = PCAI.costMeaning(S.hello && S.hello.auth);
  $('#costLabel').textContent = meaning.billed === false ? 'API-equivalent cost' : 'Estimated cost';
  $('#costNote').textContent = meaning.billed === false
    ? 'You are signed in with a Claude plan, so this run is covered by your plan’s usage limits; the dollar figure is what it would cost on the API. Figures come from the Claude CLI and are estimates.'
    : S.useApi ? 'Cost is worked out here from the token counts the API returns and list prices; your bill can differ slightly.'
    : 'Cost is the Claude CLI’s estimate from token counts and list prices; your bill can differ slightly.';
}

async function renderToday() {
  const spent = await PCAI.spentToday();
  const cap = S.settings.dailyBudgetUsd;
  $('#today').textContent = 'Today: ' + usdInr(spent, S.settings.usdToInr) + (cap ? ' of ' + usd(cap) + ' daily limit' : '') + '.';
}

// ------------------------------------------------------------------ helper / errors
function showSetup(err) {
  if (err.api) {
    renderSummary([el('h2', { text: 'API key needed' }), el('p', { text: err.text || String(err) }),
      el('p', null, el('a', { href: 'options.html', text: 'Open Settings → Connection' }), ' to paste your key.')]);
    setRunState('Not connected', 'error');
    log(err.text || String(err), 'err');
    return;
  }
  const steps = el('ol', { class: 'steps' },
    el('li', null, 'Install Claude Code and sign in once: run ', el('code', { text: 'claude' }), ' in a terminal.'),
    el('li', null, 'Open the extension folder\'s ', el('code', { text: 'host' }), ' folder and run ',
      el('code', { text: 'install.sh' }), ' (macOS / Linux) or ', el('code', { text: 'install.bat' }), ' (Windows).'),
    el('li', null, 'Come back and press Compare again.'),
    el('li', null, 'No Claude Code? Paste your own Anthropic or Gemini API key in ', el('a', { href: 'options.html', text: 'Settings' }), ' instead.'));
  renderSummary([el('h2', { text: 'Claude is not connected' }), el('p', { text: err.text || String(err) }), steps,
    el('p', null, el('a', { href: 'options.html', text: 'Open Settings to check the connection' }))]);
  setRunState('Not connected', 'error');
  log(err.text || String(err), 'err');
}

function describeFailure(done) {
  const r = done.result;
  if (done.error) return done.error;
  if (done.cancelled) return 'Stopped.';
  if (!r) return 'Claude exited without a result' + (done.stderr ? ': ' + done.stderr.trim().split('\n').slice(-3).join(' ') : '.');
  if (r.subtype === 'error_max_turns') return 'Stopped at the turn limit (' + (S.mode === 'llm' ? S.settings.llmMaxTurns : S.settings.agentMaxTurns) + ' turns). Raise it in Settings if needed.';
  if (r.subtype === 'error_max_budget_usd') return 'Stopped at the per-search budget (' + usd(S.mode === 'llm' ? S.settings.llmBudgetUsd : S.settings.agentBudgetUsd) + ').';
  if (r.is_error) {
    const t = String(r.result || r.subtype || 'error');
    if (S.useApi) return t;
    if (/log ?in|not logged|authenticat|api key/i.test(t)) return 'Claude CLI is not signed in: ' + t.slice(0, 200) + ' — run `claude` in a terminal and sign in.';
    return 'Claude reported an error: ' + t.slice(0, 300);
  }
  return null;
}

function statusOf(done) {
  const r = done.result;
  if (done.cancelled) return 'cancelled';
  if (!r) return 'error';
  if (r.subtype === 'error_max_turns') return 'max_turns';
  if (r.subtype === 'error_max_budget_usd') return 'budget';
  if (r.is_error) return 'error';
  return 'ok';
}

// ------------------------------------------------------------------ stream events
function onEvent(ev) {
  if (!ev) return;
  if (ev.kind === 'system' && ev.subtype === 'init') {
    S.initModel = ev.model;
    log(ev.api ? (ev.api === 'gemini' ? 'Gemini' : 'Anthropic') + ' API call started · model ' + ev.model : 'Claude Code ' + (ev.claude_code_version || '') + ' started · model ' + ev.model);
    renderMeta({ model: ev.model });
    for (const m of ev.mcp_servers || []) {
      if (m.status !== 'connected') log('Browser tools server: ' + m.status, 'err');
    }
  } else if (ev.kind === 'system' && ev.subtype === 'api_retry') {
    log('API busy or unreachable (' + (ev.error || ev.error_status || 'retry') + '), retrying – attempt ' + ev.attempt, 'warn');
  } else if (ev.kind === 'delta') {
    if (S.mode === 'llm') onDelta(ev.text || '');
  } else if (ev.kind === 'assistant') {
    if (S.live.add(ev)) renderMeter();
    for (const b of ev.blocks || []) {
      if (b.type === 'text' && b.text.trim() && S.mode === 'agent') log('Claude: ' + b.text.trim().slice(0, 220), 'claude');
    }
  } else if (ev.kind === 'tool_results') {
    for (const it of ev.items) if (it.is_error) log('Tool error: ' + it.preview.slice(0, 160), 'warn');
  } else if (ev.kind === 'helper_error') {
    log(ev.message, 'err');
  }
}

// ------------------------------------------------------------------ agent tools
function registerListing(site, item) {
  S.counters[site] = (S.counters[site] || 0) + 1;
  const id = PCPrompts.PREFIX[site] + S.counters[site];
  S.idMap[id] = { site, item };
  return id;
}

async function readSite(site, query) {
  const prevTab = S.tabIds[site];
  const raw = await PCCore.searchSite(site, query, {
    windowId: S.me && S.me.windowId, returnTabId: S.me && S.me.id, onTab: (id) => { S.tabIds[site] = id; }
  }).catch((e) => ({ site, status: 'error', reason: String(e && e.message || e), items: [] }));
  if (prevTab && prevTab !== S.tabIds[site]) S.oldTabs.push(prevTab);
  return raw;
}

async function toolSearch(args) {
  const site = String(args.site || '').toLowerCase();
  const query = String(args.query || '').trim().slice(0, 120);
  if (!S.sites.includes(site)) return { ok: false, content: 'Unknown or unrequested site "' + site + '". Sites: ' + S.sites.join(', ') };
  if (!query) return { ok: false, content: 'query is empty' };
  S.searches[site] = (S.searches[site] || 0) + 1;
  if (S.searches[site] > 2) return { ok: false, content: 'Limit reached: ' + NAMES[site] + ' was already searched twice. Submit the comparison now.' };
  S.queries.push({ site, query });
  log('Searching ' + NAMES[site] + ' for “' + query + '”', 'tool');
  setPhase(site, 'searching', 'Searching ' + NAMES[site] + ' for “' + query + '”…');
  const raw = await readSite(site, query);
  S.raw[site] = raw;
  const items = (raw.items || []).filter((x) => x.title).slice(0, S.settings.listingsPerSite);
  const listings = items.map((it) => PCPrompts.listingJson(registerListing(site, it), it));
  log(NAMES[site] + ': ' + (listings.length ? listings.length + ' listings read' : PCPrompts.statusNote(raw) || 'no listings'), 'tool');
  setPhase(site, 'thinking', listings.length + ' listings read · Claude is choosing…');
  const out = { site, query, status: raw.status, listings_on_page: (raw.items || []).length, listings };
  const note = PCPrompts.statusNote(raw);
  if (note) out.note = note;
  return { ok: true, content: JSON.stringify(out) };
}

async function toolOpen(args) {
  const id = String(args.listing_id || '').trim();
  const entry = S.idMap[id];
  if (!entry) return { ok: false, content: 'Unknown listing id "' + id + '". Use ids returned by search_site.' };
  if (++S.opens > 3) return { ok: false, content: 'Limit reached: 3 product pages already opened. Submit the comparison now.' };
  const url = entry.item.url;
  const host = (() => { try { return new URL(url).hostname; } catch (e) { return ''; } })();
  if (!/(^|\.)((flipkart|myntra|meesho|ajio)\.com)$/.test(host)) return { ok: false, content: 'That listing does not link to a supported site.' };
  log('Opening product page ' + id + ' on ' + NAMES[entry.site], 'tool');
  const page = await PCCore.readProductPage(url, { windowId: S.me && S.me.windowId })
    .catch((e) => ({ status: 'error', reason: String(e && e.message || e) }));
  entry.page = page;
  log(id + ': ' + (page.price ? inr(page.price) : 'no price') + (page.available === false ? ', out of stock' : '') +
    (page.status !== 'ok' ? ' (' + page.status + ')' : ''), 'tool');
  return { ok: page.status === 'ok', content: JSON.stringify({ listing_id: id, site: entry.site, status: page.status,
    title: page.title, price: page.price, mrp: page.mrp, in_stock: page.available, rating: page.rating,
    sizes_in_stock: page.sizes, details: page.details }) };
}

function applyAnswer(entries, idKey) {
  const problems = [];
  const next = {};
  for (const r of entries || []) {
    const site = String(r.site || '').toLowerCase();
    if (!S.sites.includes(site)) { problems.push('unknown site ' + r.site); continue; }
    const id = r[idKey];
    if (id == null || id === '' || id === 'null') {
      next[site] = { item: null, reason: r.reason, confidence: r.confidence, caveat: r.caveat };
      continue;
    }
    const entry = S.idMap[id];
    if (!entry || entry.site !== site) { problems.push('"' + id + '" is not a ' + NAMES[site] + ' listing id'); continue; }
    next[site] = { id, item: entry.item, page: entry.page, reason: r.reason, confidence: r.confidence, caveat: r.caveat };
  }
  return { next, problems };
}

function siteStatusAnswer(site) {
  const raw = S.raw[site];
  if (raw && (raw.status === 'blocked' || raw.status === 'error')) return { status: raw.status, note: raw.reason };
  return null;
}

async function toolSubmit(args) {
  const { next, problems } = applyAnswer(args.results, 'listing_id');
  if (problems.length) return { ok: false, content: 'Not saved: ' + problems.join('; ') + '. Fix the ids and submit again.' };
  for (const site of S.sites) S.answer[site] = siteStatusAnswer(site) || next[site] || { item: null, reason: 'No answer for this site.' };
  S.summaryText = String(args.summary || '').slice(0, 300);
  S.submitted = true;
  log('Claude submitted the comparison', 'tool');
  updateCheapest();
  return { ok: true, content: 'Saved. Finish now with one short sentence.' };
}

async function onToolCall(name, args) {
  S.toolCalls += 1;
  if (S.finished) return { ok: false, content: 'The run has ended.' };
  if (name === 'search_site') return toolSearch(args);
  if (name === 'open_listing') return toolOpen(args);
  if (name === 'submit_comparison') return toolSubmit(args);
  return { ok: false, content: 'Unknown tool ' + name };
}

// ------------------------------------------------------------------ the two modes
function claudeRequest(extra) {
  const st = S.settings;
  const llm = S.mode === 'llm';
  return Object.assign({
    runId: 'r' + Date.now().toString(36),
    mode: S.mode,
    model: S.modelOverride || (llm ? st.llmModel : st.agentModel),
    maxTurns: llm ? st.llmMaxTurns : st.agentMaxTurns,
    maxBudgetUsd: llm ? st.llmBudgetUsd : st.agentBudgetUsd,
    isolate: st.isolate, bare: st.bare, claudePath: st.claudePath || undefined
  }, extra);
}

async function runLlm() {
  // 1. read every site in the browser
  log('Reading ' + S.sites.map((s) => NAMES[s]).join(', ') + ' in background tabs');
  await Promise.all(S.sites.map(async (site) => {
    S.raw[site] = await readSite(site, S.query);
    const n = (S.raw[site].items || []).length;
    log(NAMES[site] + ': ' + (n ? n + ' listings read' : PCPrompts.statusNote(S.raw[site]) || 'no listings'));
    const bad = siteStatusAnswer(site);
    if (bad) { S.answer[site] = bad; renderCard(site); } else setPhase(site, 'thinking', n + ' listings read · waiting for Claude…');
  }));
  const usable = S.sites.filter((s) => !S.answer[s] && (S.raw[s].items || []).length);
  for (const s of S.sites) if (!S.answer[s] && !usable.includes(s)) S.answer[s] = { item: null, reason: '' };
  if (!usable.length) {
    log('No listings to send to Claude – no tokens used.');
    return null;
  }
  // 2. v2.1 Rules first: where the no-AI matcher is sure, take its answer and do not ask Claude about that site
  if (S.rulesFirst) {
    for (const s of usable.slice()) {
      const items = (S.raw[s].items || []).slice(0, S.settings.listingsPerSite);
      const sure = surePick(items);
      if (!sure) continue;
      for (const it of items) registerListing(s, it);
      const hit = Object.entries(S.idMap).find(([, v]) => v.site === s && v.item === items[sure.rank]);
      S.answer[s] = { id: hit ? hit[0] : null, item: items[sure.rank], byRules: true, confidence: 'high',
        reason: 'Rules is sure (score ' + sure.score + ', no other close listing), so Claude was not asked about this site.' };
      usable.splice(usable.indexOf(s), 1);
      log(NAMES[s] + ': Rules is sure (score ' + sure.score + ') – no Claude needed', 'ok');
      renderCard(s);
    }
    if (!usable.length) {
      log('Rules was sure on every site – no Claude call, no tokens used', 'ok');
      return null;
    }
  }
  S.claudeSites = usable.slice();
  // 3. one Claude call that picks a listing per remaining site
  const sitesRaw = {};
  for (const s of usable) sitesRaw[s] = S.raw[s];
  const { prompt, idMap } = PCPrompts.buildLlmPrompt(S.query, sitesRaw, S.settings.listingsPerSite);
  Object.assign(S.idMap, idMap);
  log('Sending ' + Object.keys(idMap).length + ' listings to ' + (S.useApi ? PCApi.resolve(S.settings, S.modelOverride || S.settings.llmModel).model : 'Claude (' + (S.modelOverride || S.settings.llmModel) + ')'));
  for (const s of usable) setPhase(s, 'thinking', (S.raw[s].items || []).length + ' listings read · Claude is choosing…');

  // 4. v2: stream the reply, check it against the schema, and retry once with the validator's errors
  const cliSchema = S.settings.jsonMode === 'cli' && !S.useApi;
  const runs = [];
  let attemptPrompt = prompt, out = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    startLiveReply(attempt);
    const t0 = Date.now();
    const done = await S.bridge.run(claudeRequest({
      prompt: attemptPrompt,
      systemPrompt: cliSchema ? PCPrompts.LLM_SYSTEM : PCPrompts.LLM_SYSTEM_JSON,
      jsonSchema: cliSchema ? PCPrompts.LLM_SCHEMA : undefined,
      partialMessages: S.settings.streamReply !== false
    }), { onEvent, onStarted: (m) => { S.runId = m.runId; $('#stop').hidden = false; } });
    runs.push(done);
    if (done.cancelled || !done.result || done.result.is_error) break;
    const r = done.result;
    if (r.truncated) log('The reply hit the output limit and was cut off; the validator will reject it.', 'warn');
    let text = r.structured_output ? JSON.stringify(r.structured_output) : String(r.result || '');
    if (!S.stream.text && text) S.stream.text = text;           // no partial messages: show the whole reply at once
    if (attempt === 1 && (S.settings.testBreakFirstReply || S.demoRetry) && !S.test) {
      text = text.replace(/"confidence"\s*:\s*"(high|medium|low)"/, '"confidence":"very sure"');
      log('Test setting: the first reply was changed on purpose so the validator rejects it', 'warn');
    }
    const parsed = PCSchema.parseReply(text);
    const errors = parsed.error ? [parsed.error] : PCSchema.validate(PCPrompts.LLM_SCHEMA, parsed.value).concat(checkAgainstRequest(parsed.value, usable));
    S.validation.push({ attempt, ok: !errors.length, errors, ms: Date.now() - t0, ttftMs: S.stream.firstAt ? S.stream.firstAt - t0 : null });
    renderValidation();
    if (!errors.length) { out = parsed.value; log('Reply ' + attempt + ' passed validation', 'ok'); break; }
    log('Reply ' + attempt + ' failed validation: ' + errors.slice(0, 3).join('; ') + (errors.length > 3 ? ' …' : ''), attempt === 1 ? 'warn' : 'err');
    if (attempt === 1) {
      log('Retrying once, with the validator\'s errors in the prompt', 'warn');
      attemptPrompt = PCPrompts.retryPrompt(prompt, text, errors);
    }
  }
  if (out) {
    const { next } = applyAnswer(out.sites, 'match_id');
    for (const s of usable) S.answer[s] = next[s] || { item: null, reason: 'Claude did not answer for this site.' };
    S.summaryText = String(out.summary || '').slice(0, 300);
    log('Claude picked the listings');
  } else if (S.validation.length) {
    for (const s of usable) S.answer[s] = { item: null, reason: 'Claude\'s reply was still invalid after one retry, so nothing is shown.' };
  }
  return mergeRuns(runs);
}

// Rules is "sure" when its best listing scores high, passes the brand and variant checks with nothing to flag,
// and no different product scores close to it.
const SURE_SCORE = 0.9;
function surePick(items) {
  const m = PCMatcher.pick(S.query, items);
  const b = m.best;
  if (!b || b.score < SURE_SCORE || b.sponsored || b.available === false) return null;
  if (!PCMatcher.brandCheck(S.query, b).verified) return null;
  const vc = PCMatcher.variantCheck(S.query, b);
  if (!vc.ok || vc.soft.length) return null;
  const rival = m.matches.some((x) => x !== b && x.score >= b.score - 0.1 && !PCMatcher.sameProduct(S.query, b, x));
  return rival ? null : b;
}

// v2: problems the JSON Schema cannot see: wrong sites, made-up or cross-site listing ids, duplicates
function checkAgainstRequest(v, usable) {
  const errors = [];
  const seen = new Set();
  (v.sites || []).forEach((r, i) => {
    if (!r || typeof r !== 'object') return;
    if (!usable.includes(r.site)) errors.push('sites[' + i + '].site "' + r.site + '" was not in the request (sites: ' + usable.join(', ') + ')');
    if (seen.has(r.site)) errors.push('sites[' + i + '] repeats site "' + r.site + '"');
    seen.add(r.site);
    if (r.match_id != null) {
      const e = S.idMap[r.match_id];
      if (!e) errors.push('sites[' + i + '].match_id "' + r.match_id + '" is not a listing id from the request');
      else if (e.site !== r.site) errors.push('sites[' + i + '].match_id "' + r.match_id + '" belongs to ' + e.site + ', not ' + r.site);
    }
  });
  for (const s of usable) if (!seen.has(s)) errors.push('sites has no entry for "' + s + '"');
  return errors;
}

// add up two CLI runs (first reply + retry) so tokens, cost and time cover both
function mergeRuns(runs) {
  if (runs.length < 2) return runs[0] || null;
  const last = runs[runs.length - 1];
  const rs = runs.map((d) => d.result).filter(Boolean);
  if (!rs.length) return last;
  const r = Object.assign({}, rs[rs.length - 1]);
  const add = (k) => rs.reduce((a, x) => a + (x[k] || 0), 0);
  r.total_cost_usd = add('total_cost_usd'); r.duration_api_ms = add('duration_api_ms'); r.num_turns = add('num_turns');
  r.modelUsage = {};
  for (const x of rs) {
    for (const [m, u] of Object.entries(x.modelUsage || {})) {
      const t = r.modelUsage[m] || (r.modelUsage[m] = {});
      for (const [k, v] of Object.entries(u)) if (typeof v === 'number') t[k] = (t[k] || 0) + v;
    }
  }
  return Object.assign({}, last, { result: r });
}

// ------------------------------------------------------------------ v2: live reply + validation panel
function startLiveReply(attempt) {
  S.stream = { text: '', firstAt: 0, attempt };
  $('#liveBox').hidden = false;
  $('#liveTitle').textContent = attempt === 1 ? 'Live reply' : 'Live reply · retry';
  $('#liveText').textContent = '';
  $('#liveText').classList.add('typing');
}

function onDelta(text) {
  if (!S.stream) return;
  if (!S.stream.firstAt) { S.stream.firstAt = Date.now(); log('First words of the reply arrived', 'claude'); }
  S.stream.text += text;
  const box = $('#liveText');
  box.textContent = S.stream.text;
  box.scrollTop = box.scrollHeight;
  const picks = PCSchema.partialPicks(S.stream.text);
  for (const [site, id] of Object.entries(picks)) {
    if (!S.sites.includes(site) || S.answer[site]) continue;
    const e = id && S.idMap[id];
    setPhase(site, 'thinking', e ? 'Claude is choosing ' + id + ' · ₹' + Number(e.item.price || 0).toLocaleString('en-IN') + ' (checking…)'
      : 'Claude found no match (checking…)');
  }
}

function renderValidation() {
  $('#liveText').classList.remove('typing');
  const box = $('#valState');
  box.textContent = '';
  for (const v of S.validation) {
    box.append(el('div', { class: 'val ' + (v.ok ? 'ok' : 'bad') },
      el('b', { text: (v.ok ? '✓ Reply ' : '✗ Reply ') + v.attempt + (v.ok ? ' valid' : ' invalid') }),
      el('span', { text: ' · ' + dur(v.ms) + (v.ttftMs != null ? ' · first words after ' + dur(v.ttftMs) : '') }),
      v.ok ? '' : el('ul', null, ...v.errors.slice(0, 4).map((e) => el('li', { text: e })))));
  }
}

async function runRules() {
  // Pure code matching: read every site, apply PCMatcher.pick(), no Claude call
  log('Reading ' + S.sites.map((s) => NAMES[s]).join(', ') + ' in background tabs');
  await Promise.all(S.sites.map(async (site) => {
    S.raw[site] = await readSite(site, S.query);
    const n = (S.raw[site].items || []).length;
    log(NAMES[site] + ': ' + (n ? n + ' listings read' : PCPrompts.statusNote(S.raw[site]) || 'no listings'));
    const bad = siteStatusAnswer(site);
    if (bad) { S.answer[site] = bad; renderCard(site); return; }
    if (!n) { S.answer[site] = { item: null, reason: 'No listings found.' }; renderCard(site); return; }
    setPhase(site, 'thinking', n + ' listings read · matching…');
    const items = (S.raw[site].items || []).slice(0, S.settings.listingsPerSite);
    // register IDs
    for (const it of items) registerListing(site, it);
    const m = PCMatcher.pick(S.query, items);
    const best = m.matches.find((x) => PCMatcher.brandCheck(S.query, x).verified && PCMatcher.variantCheck(S.query, x).ok) || m.best;
    if (best) {
      const hit = Object.entries(S.idMap).find(([, v]) => v.site === site && v.item.url === best.url);
      S.answer[site] = {
        id: hit ? hit[0] : null, item: hit ? hit[1].item : best,
        reason: 'Score ' + best.score + (best.penalties.length ? ' (penalties: ' + best.penalties.map((p) => p[0]).join(', ') + ')' : '') +
          (best !== m.best ? '. Skipped a higher-scoring listing that is a different variant or brand.' : ''),
        confidence: best.score >= 0.9 ? 'high' : best.score >= 0.75 ? 'medium' : 'low'
      };
    } else {
      const why = m.closest ? 'Closest: "' + PCPrompts.fullTitle(m.closest).slice(0, 80) + '" (score ' + m.closest.score + ', ' +
        (m.closest.critical ? 'missing key terms: ' + m.closest.missing.join(', ') : 'below threshold') + ')' : 'No results.';
      S.answer[site] = { item: null, reason: why };
    }
    renderCard(site);
  }));
  log('Rules matching complete — no AI tokens used');
  return null;
}

async function runAgent() {
  const tools = PCPrompts.agentTools(S.sites);
  log('Starting the agent (' + S.settings.agentModel + ') with browser tools');
  return S.bridge.run(claudeRequest({ prompt: PCPrompts.buildAgentPrompt(S.query, S.sites), systemPrompt: PCPrompts.AGENT_SYSTEM, tools }),
    { onEvent, onToolCall, onStarted: (m) => { S.runId = m.runId; $('#stop').hidden = false; } });
}

async function finishTabs() {
  const ids = Object.values(S.tabIds);
  if (S.oldTabs.length) await chrome.tabs.remove(S.oldTabs).catch(() => {});
  if (!S.settings.keepTabs) { await chrome.tabs.remove(ids).catch(() => {}); return; }
  if (ids.length && chrome.tabGroups) {
    try {
      const g = await chrome.tabs.group({ tabIds: ids });
      await chrome.tabGroups.update(g, { title: S.query.slice(0, 24), color: 'purple', collapsed: false });
    } catch (e) { /* tab groups unavailable */ }
  }
}

async function start(query, mode) {
  S.query = query;
  S.mode = mode;
  S.settings = await PCAI.getSettings();
  S.rulesFirst = mode === 'llm' && (S.rulesFirstParam != null ? S.rulesFirstParam === '1' : S.settings.rulesFirst !== false);
  S.sites = PC_SITE_ORDER.filter((k) => S.settings.sites[k] !== false);
  S.live = PCAI.makeLiveMeter();
  S.me = await chrome.tabs.getCurrent();
  document.title = 'Price Compare AI – ' + query;
  $('#q').value = query;
  setModeButtons(mode);
  renderMeta();
  renderMeter();
  renderToday();

  const { recent = [] } = await chrome.storage.local.get('recent');
  await chrome.storage.local.set({ recent: [query].concat(recent.filter((x) => x.toLowerCase() !== query.toLowerCase())).slice(0, 12) });

  // daily limit
  const spent = await PCAI.spentToday();
  if (!S.test && S.settings.dailyBudgetUsd && spent >= S.settings.dailyBudgetUsd) {
    renderSummary([el('h2', { text: 'Daily limit reached' }),
      el('p', { text: 'Claude runs today have cost ' + usd(spent) + ', which meets the daily limit of ' + usd(S.settings.dailyBudgetUsd) + '.' }),
      el('p', null, el('a', { href: 'options.html', text: 'Change the limit in Settings' }), ' or ', el('a', { href: 'usage.html', text: 'see usage' }), '.')]);
    setRunState('Limit reached', 'error');
    return;
  }

  // Rules mode needs no AI. LLM pick reaches the model either through Claude Code on this computer (local helper)
  // or, v2.2, directly with the user's own Anthropic / Gemini API key (api.js).
  S.useApi = mode === 'llm' && (S.settings.provider === 'anthropic' || S.settings.provider === 'gemini' || /^gemini/i.test(S.modelOverride || ''));
  if (mode === 'agent' && S.settings.provider !== 'cli') {
    renderSummary([el('h2', { text: 'Agent mode needs Claude Code' }),
      el('p', { text: 'Agent mode lets Claude drive the searches with tools, which runs through Claude Code on this computer. ' +
        'With an API key, use LLM pick (or Rules).' }),
      el('p', null, el('a', { href: 'options.html', text: 'Open Settings' }))]);
    setRunState('Not available', 'error');
    await reportTest('helper_error', 'Agent mode needs Claude Code');
    return;
  }
  if (mode !== 'rules') {
    S.bridge = S.useApi ? new PCApi.ApiBridge(S.settings, S.modelOverride || S.settings.llmModel) : new ClaudeBridge();
    setRunState('Connecting…');
    try {
      S.hello = await S.bridge.hello(S.settings.claudePath);
    } catch (e) {
      showSetup(e);
      await reportTest('helper_error', e.text || String(e));
      return;
    }
    if (S.hello.error) { showSetup({ text: S.hello.error, api: S.useApi }); await reportTest('helper_error', S.hello.error); return; }
    if (S.useApi) {
      const r = PCApi.resolve(S.settings, S.modelOverride || S.settings.llmModel);
      log('Using the ' + (r.provider === 'gemini' ? 'Gemini' : 'Anthropic') + ' API with your key · model ' + r.model);
    }
    if (S.hello.auth && S.hello.auth.loggedIn === false && !S.settings.bare) {
      log('The Claude CLI reports it is not signed in; the run will fail unless an API key is set.', 'warn');
    }
  }
  renderMeta();
  renderMeter();

  S.sites.forEach(makeCard);
  S.finished = false;
  renderSummary();
  S.startTs = Date.now();
  S.timer = setInterval(renderMeter, 500);
  setRunState('Running', 'run');

  let done = null, failure = null;
  try {
    done = mode === 'rules' ? await runRules() : mode === 'agent' ? await runAgent() : await runLlm();
  } catch (e) {
    failure = e && e.text ? e.text : String(e && e.message || e);
  }
  S.finished = true;
  S.endTs = Date.now();
  clearInterval(S.timer);
  $('#stop').hidden = true;

  if (done) {
    S.usage = PCAI.usageFromResult(done.result, S.live);
    failure = describeFailure(done);
    if (mode === 'agent' && !S.submitted && !failure) failure = 'The agent finished without submitting a comparison.';
  }
  if (failure) log(failure, 'err');
  for (const s of S.sites) {
    if (!S.answer[s]) S.answer[s] = siteStatusAnswer(s) || null;
    if (!S.answer[s]) S.phase[s] = { phase: 'none', text: failure || 'Claude did not give an answer for this site.' };
  }
  updateCheapest();
  renderMeter();
  setRunState(failure ? (done && done.cancelled ? 'Stopped' : 'Problem') : 'Done', failure ? 'error' : 'ok');

  if (mode === 'rules') {
    S.endTs = Date.now();
    await PCAI.addRun({
      query, mode, model: 'none', status: 'ok',
      tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      models: {}, costUsd: 0, turns: 0, toolCalls: 0, durationMs: S.endTs - S.startTs,
      apiMs: 0, partial: false, sites: S.sites,
      found: S.sites.filter((s) => S.answer[s] && S.answer[s].item).length + '/' + S.sites.length,
      auth: 'none', test: !!S.test
    });
    log('Recorded — no AI tokens used, $0 cost');
  } else if (done) {
    const u = S.usage;
    await PCAI.addRun({
      query, mode, model: Object.keys(u.models).join(', ') || S.initModel || claudeRequest({}).model,
      status: statusOf(done), tokens: { input: u.input, output: u.output, cacheRead: u.cacheRead, cacheWrite: u.cacheWrite, total: u.total },
      models: u.models, costUsd: u.costUsd, turns: u.turns, toolCalls: S.toolCalls, durationMs: S.endTs - S.startTs,
      apiMs: u.apiMs, partial: u.partial, sites: S.sites,
      found: S.sites.filter((s) => S.answer[s] && S.answer[s].item).length + '/' + S.sites.length,
      auth: S.hello && S.hello.auth ? S.hello.auth.authMethod : null, test: !!S.test
    });
    log('Recorded in Usage & cost: ' + num(u.total) + ' tokens, ' + (u.costUsd == null ? 'cost not reported' : usdInr(u.costUsd, S.settings.usdToInr)));
  }
  renderToday();
  await finishTabs();
  if (S.bridge) S.bridge.disconnect();
  await reportTest(done ? statusOf(done) : (failure ? 'error' : 'no_listings'), failure);
}

// ------------------------------------------------------------------ page wiring
function setModeButtons(mode) {
  for (const b of document.querySelectorAll('.seg button')) b.setAttribute('aria-checked', String(b.dataset.mode === mode));
}
let pickedMode = null;
for (const b of document.querySelectorAll('.seg button')) {
  b.addEventListener('click', () => { pickedMode = b.dataset.mode; setModeButtons(pickedMode); });
}
$('#stop').addEventListener('click', () => {
  if (S.bridge && S.runId) { S.bridge.cancel(S.runId); log('Stopping…', 'warn'); $('#stop').disabled = true; }
});
$('#form').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('#q').value.trim();
  if (!q) return;
  location.search = '?q=' + encodeURIComponent(q) + '&mode=' + (pickedMode || S.mode || 'llm');
});
window.addEventListener('beforeunload', () => { if (S.bridge && S.runId && !S.finished) S.bridge.cancel(S.runId); });

(async () => {
  const params = new URLSearchParams(location.search);
  const settings = await PCAI.getSettings();
  const mode = ['rules', 'llm', 'agent'].includes(params.get('mode')) ? params.get('mode') : settings.mode;
  pickedMode = mode;
  setModeButtons(mode);
  S.settings = settings;
  const q = (params.get('q') || '').trim();
  S.test = params.get('test') || null;
  S.rulesFirstParam = params.get('rf');
  S.demoRetry = params.get('demo') === 'retry';     // demo video: spoil the first reply so the retry shows (labelled in the log)
  S.modelOverride = /^[a-z0-9.-]+$/i.test(params.get('model') || '') ? params.get('model') : null;
  if (q) {
    start(q, mode).catch(async (e) => {
      log('Unexpected error: ' + (e && e.message || e), 'err');
      setRunState('Problem', 'error');
      S.finished = true;
      await reportTest('error', 'page error: ' + (e && e.message || e));
    });
    return;
  }
  renderToday();
  renderSummary([el('h2', { text: 'Search a product to compare prices' }),
    el('p', { text: 'Rules: pure code matching — free, instant, no AI needed. '
      + 'LLM pick: the extension reads the sites and Claude chooses the matching listing in one call. '
      + 'Agent: Claude runs the searches itself and can re-search or open product pages.' })]);
  $('#q').focus();
})();
