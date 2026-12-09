'use strict';
const $ = (s) => document.querySelector(s);
const { el, num, usd, inr, dur } = PCAI;

const STATUS = { ok: ['Done', ''], error: ['Error', 'bad'], cancelled: ['Stopped', 'mid'], max_turns: ['Turn limit', 'mid'],
  budget: ['Budget limit', 'mid'] };

async function render() {
  const s = await PCAI.getSettings();
  const runs = await PCAI.ledger();
  const rate = s.usdToInr;
  const now = new Date();
  const day = PCAI.startOfDay(now);
  const periods = [
    ['Today', day], ['Last 7 days', day - 6 * 864e5], ['This month', new Date(now.getFullYear(), now.getMonth(), 1).getTime()], ['All time', 0]
  ];
  const tiles = $('#tiles');
  tiles.textContent = '';
  for (const [label, since] of periods) {
    const t = PCAI.totals(runs.filter((r) => r.ts >= since));
    const tile = el('div', { class: 'tile' },
      el('h4', { text: label }),
      el('div', null, el('span', { class: 'big', text: usd(t.costUsd) }), el('span', { class: 'inr', text: '≈ ' + inr(t.costUsd * rate) })),
      el('p', { text: t.runs + ' search' + (t.runs === 1 ? '' : 'es') + ' · ' + num(t.total) + ' tokens' }),
      el('p', { text: 'in ' + num(t.input) + ' · out ' + num(t.output) + ' · cache ' + num(t.cacheRead + t.cacheWrite) }));
    if (label === 'Today' && s.dailyBudgetUsd) {
      const pct = Math.min(100, (t.costUsd / s.dailyBudgetUsd) * 100);
      tile.append(el('div', { class: 'bar' + (pct >= 100 ? ' over' : '') }, el('i', { style: 'width:' + pct.toFixed(1) + '%' })),
        el('p', { text: usd(t.costUsd) + ' of ' + usd(s.dailyBudgetUsd) + ' daily limit' }));
    }
    tiles.append(tile);
  }
  const auths = [...new Set(runs.map((r) => r.auth).filter(Boolean))];
  const meaning = PCAI.costMeaning({ authMethod: auths[auths.length - 1] });
  $('#meaning').textContent = auths.length ? 'Signed in with: ' + auths.join(', ') + '. ' + meaning.label + '.' : '';

  // breakdown
  const groups = {};
  for (const r of runs) {
    const k = r.mode + '|' + (r.model || '?');
    (groups[k] = groups[k] || []).push(r);
  }
  const tb = $('#breakdown tbody');
  tb.textContent = '';
  for (const [k, list] of Object.entries(groups).sort((a, b) => b[1].length - a[1].length)) {
    const [mode, model] = k.split('|');
    const t = PCAI.totals(list);
    tb.append(el('tr', null, el('td', { text: mode === 'llm' ? 'LLM pick' : mode === 'rules' ? 'Rules' : 'Agent' }), el('td', { text: model }),
      el('td', { class: 'n', text: t.runs }), el('td', { class: 'n', text: num(t.total / t.runs) }),
      el('td', { class: 'n', text: usd(t.costUsd / t.runs) }), el('td', { class: 'n', text: dur(t.ms / t.runs) }),
      el('td', { class: 'n', text: usd(t.costUsd) })));
  }

  // every run, newest first
  const body = $('#runs tbody');
  body.textContent = '';
  $('#empty').hidden = runs.length > 0;
  for (const r of runs.slice().reverse().slice(0, 500)) {
    const [label, cls] = STATUS[r.status] || [r.status, 'mid'];
    const tk = r.tokens || {};
    body.append(el('tr', null,
      el('td', { text: new Date(r.ts).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' }) }),
      el('td', { class: 'q', title: r.query, text: r.query }),
      el('td', { text: r.mode === 'llm' ? 'LLM' : r.mode === 'rules' ? 'Rules' : 'Agent' }),
      el('td', { text: (r.model || '').replace(/^claude-/, '') }),
      el('td', null, el('span', { class: 'st ' + cls, text: label }), r.found ? ' ' + r.found : ''),
      el('td', { class: 'n', text: num(tk.input) }), el('td', { class: 'n', text: r.partial ? '?' : num(tk.output) }),
      el('td', { class: 'n', text: num(tk.cacheRead) }), el('td', { class: 'n', text: num(tk.cacheWrite) }),
      el('td', { class: 'n', text: num(tk.total) }),
      el('td', { class: 'n', title: r.costUsd == null ? '' : inr(r.costUsd * rate), text: usd(r.costUsd) }),
      el('td', { class: 'n', text: r.turns == null ? '—' : r.turns }),
      el('td', { class: 'n', text: dur(r.durationMs) })));
  }
}

$('#csv').addEventListener('click', async () => {
  const s = await PCAI.getSettings();
  const csv = PCAI.toCsv(await PCAI.ledger(), s.usdToInr);
  const a = el('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: 'price-compare-ai-usage.csv' });
  document.body.append(a); a.click(); a.remove();
});
$('#clear').addEventListener('click', async () => {
  if (!confirm('Delete the whole usage history? This cannot be undone.')) return;
  await PCAI.clearLedger();
  render();
});
chrome.storage.onChanged.addListener((c) => { if (c.usageLog || c.settings) render(); });
render();
