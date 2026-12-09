'use strict';
const $ = (s) => document.querySelector(s);

async function open(query) {
  const q = String(query || '').trim();
  if (!q) { $('#q').focus(); return; }
  const mode = document.querySelector('input[name=mode]:checked').value;
  await PCAI.saveSettings({ mode });
  chrome.tabs.create({ url: chrome.runtime.getURL('compare.html') + '?q=' + encodeURIComponent(q) + '&mode=' + mode });
  window.close();
}

(async () => {
  const s = await PCAI.getSettings();
  document.querySelector('input[name=mode][value="' + s.mode + '"]').checked = true;
  for (const cb of document.querySelectorAll('#sites input')) {
    cb.checked = s.sites[cb.value] !== false;
    cb.addEventListener('change', async () => {
      const sites = {};
      for (const c of document.querySelectorAll('#sites input')) sites[c.value] = c.checked;
      if (!Object.values(sites).some(Boolean)) { cb.checked = true; return; }
      await PCAI.saveSettings({ sites });
    });
  }
  for (const r of document.querySelectorAll('input[name=mode]')) r.addEventListener('change', () => PCAI.saveSettings({ mode: r.value }));

  for (const [mode, id] of [['rules', '#estRules'], ['llm', '#estLlm'], ['agent', '#estAgent']]) {
    if (mode === 'rules') { $(id).textContent = 'No AI cost.'; continue; }
    const t = await PCAI.typicalCost(mode);
    $(id).textContent = t ? 'Typical: ' + PCAI.usdInr(t.avg, s.usdToInr) + ' per search (last ' + t.n + ').' : 'No runs yet.';
  }
  const spent = await PCAI.spentToday();
  $('#today').textContent = 'Spent today: ' + PCAI.usdInr(spent, s.usdToInr) + (s.dailyBudgetUsd ? ' of ' + PCAI.usd(s.dailyBudgetUsd) + ' limit' : '');

  const { recent = [] } = await chrome.storage.local.get('recent');
  if (recent.length) {
    $('#recentWrap').hidden = false;
    for (const q of recent.slice(0, 8)) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = q; b.title = q;
      b.addEventListener('click', () => open(q));
      const li = document.createElement('li'); li.append(b); $('#recent').append(li);
    }
  }
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.id && /^https?:/.test(tab.url || '')) {
      const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => String(getSelection()).trim() });
      if (r && r.result && r.result.length < 120) $('#q').value = r.result;
    }
  } catch (e) { /* no access to this page */ }
})();

$('#form').addEventListener('submit', (e) => { e.preventDefault(); open($('#q').value); });
