'use strict';
const $ = (s) => document.querySelector(s);
const { el } = PCAI;
let savedTimer;

function flash() {
  $('#saved').hidden = false;
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => { $('#saved').hidden = true; }, 1200);
}

async function check() {
  const st = $('#connState'), info = $('#connInfo');
  st.className = 'state'; st.textContent = 'Checking…'; info.textContent = '';
  $('#setup').hidden = true;
  const s = await PCAI.getSettings();
  const b = new ClaudeBridge();
  const add = (k, v) => info.append(el('dt', { text: k }), el('dd', { text: v == null ? '—' : String(v) }));
  try {
    const h = await b.hello(s.claudePath);
    add('Helper', 'v' + h.hostVersion + ' · Python ' + h.python + ' · ' + h.platform);
    add('Claude CLI', h.claudePath ? (h.claudePath + (h.claudeVersion ? ' (' + h.claudeVersion + ')' : '')) : 'not found');
    if (h.error) throw { text: h.error, installed: true };
    const a = h.auth || {};
    add('Signed in', a.loggedIn ? 'yes – ' + (a.authMethod || 'unknown method') + (a.apiProvider && a.apiProvider !== 'firstParty' ? ' via ' + a.apiProvider : '') : 'no');
    const meaning = PCAI.costMeaning(a);
    add('Cost shown as', meaning.label);
    if (a.loggedIn === false) {
      st.className = 'state missing'; st.textContent = 'Not signed in';
      info.append(el('dt', { text: 'Fix' }), el('dd', null, 'Run ', el('code', { text: 'claude' }), ' in a terminal and sign in, or set ANTHROPIC_API_KEY for the browser.'));
    } else {
      st.className = 'state ok'; st.textContent = 'Connected';
      if (h.autostartTest) chrome.tabs.create({ url: chrome.runtime.getURL('aitest.html') + '?autorun=1' });
    }
  } catch (e) {
    st.className = 'state error'; st.textContent = e.installed ? 'Claude CLI problem' : 'Not connected';
    add('Problem', e.text || String(e));
    $('#setup').hidden = false;
  } finally {
    b.disconnect();
  }
}

async function fill() {
  const s = await PCAI.getSettings();
  for (const sel of document.querySelectorAll('select[data-key$="Model"]')) {
    sel.textContent = '';
    for (const m of PCAI.MODELS) sel.append(el('option', { value: m.id, text: m.label }));
    sel.append(el('option', { value: '__custom', text: 'Other (type below)' }));
    const v = s[sel.dataset.key];
    const known = PCAI.MODELS.some((m) => m.id === v);
    sel.value = known ? v : '__custom';
    const custom = document.querySelector('[data-custom="' + sel.dataset.key + '"]');
    custom.value = known ? '' : v;
    custom.hidden = known;
  }
  for (const inp of document.querySelectorAll('[data-key]:not([data-key$="Model"])')) {
    const v = s[inp.dataset.key];
    if (inp.type === 'checkbox') inp.checked = !!v; else inp.value = v == null ? '' : v;
  }
  for (const cb of document.querySelectorAll('[data-site]')) cb.checked = s.sites[cb.dataset.site] !== false;
}

document.addEventListener('change', async (e) => {
  const t = e.target;
  if (t.dataset.site) {
    const sites = {};
    for (const cb of document.querySelectorAll('[data-site]')) sites[cb.dataset.site] = cb.checked;
    if (!Object.values(sites).some(Boolean)) { t.checked = true; return; }
    await PCAI.saveSettings({ sites }); flash(); return;
  }
  if (t.dataset.custom) {
    if (t.value.trim()) { await PCAI.saveSettings({ [t.dataset.custom]: t.value.trim() }); flash(); }
    return;
  }
  const key = t.dataset.key;
  if (!key) return;
  if (t.tagName === 'SELECT' && key.endsWith('Model')) {
    const custom = document.querySelector('[data-custom="' + key + '"]');
    custom.hidden = t.value !== '__custom';
    if (t.value === '__custom') { custom.focus(); return; }
  }
  let v = t.type === 'checkbox' ? t.checked : t.value;
  if (t.dataset.num !== undefined) {
    v = parseFloat(v);
    if (!isFinite(v) || v < 0) { fill(); return; }
  }
  if (key === 'claudePath' || /ApiKey$|ModelName$/.test(key)) v = String(v).trim();
  await PCAI.saveSettings({ [key]: v });
  flash();
});

// v2.2: show the key fields for the chosen connection; the Claude Code panel only matters for 'cli' and Agent mode
async function showProvider() {
  const s = await PCAI.getSettings();
  for (const d of document.querySelectorAll('.apiOnly')) d.hidden = !d.dataset.for.split(' ').includes(s.provider);
  $('#conn').hidden = s.provider !== 'cli';   // the Claude Code panel matters only for that connection (and Agent mode)
  const st = $('#provState');
  const key = s.provider === 'anthropic' ? s.anthropicApiKey : s.provider === 'gemini' ? s.geminiApiKey : null;
  st.className = 'state' + (s.provider === 'cli' ? '' : key ? ' ok' : ' missing');
  st.textContent = s.provider === 'cli' ? 'Claude Code' : key ? 'Key saved' : 'No key yet';
}
document.addEventListener('change', (e) => { if (['provider', 'anthropicApiKey', 'geminiApiKey'].includes(e.target.dataset.key)) setTimeout(showProvider, 50); });
$('#checkKey').addEventListener('click', async () => {
  const s = await PCAI.getSettings();
  const out = $('#keyResult');
  out.textContent = 'Checking…';
  try {
    const r = await PCApi.checkKey(s, s.provider);
    out.textContent = r.text;
    out.style.color = r.ok ? '#067647' : '#b42318';
  } catch (e) {
    out.textContent = 'Could not reach the API: ' + (e.message || e);
    out.style.color = '#b42318';
  }
});
showProvider();

$('#recheck').addEventListener('click', check);
$('#reset').addEventListener('click', async () => {
  if (!confirm('Reset all settings to their defaults? Your usage history is kept.')) return;
  await chrome.storage.local.remove('settings');
  await fill(); flash();
});
$('#extId').textContent = chrome.runtime.id;
fill();
check();
