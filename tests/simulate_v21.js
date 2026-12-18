// node tests/simulate_v21.js — replays the v2.1 checks on the hand-judged 8 Dec test (test-results/judgments.json),
// using the listings Claude saw, so the effect of each change can be measured without spending tokens.
const M = require('../matcher.js');
const d = require('../test-results/ai-test-results.json');
const J = require('../test-results/judgments.json').checks;
const runs = {}; for (const r of d.results) if (r.mode === 'llm' && r.status === 'ok') runs[r.i + 1] = r;
const ok = (v) => !!v && v.verdict === 'correct';
const listing = (a) => ({ id: a[0], title: a[1], price: a[2], available: a[3] !== 0, context: a[4], url: a[5] });
let n = 0, llm = 0, sure = 0, sureRight = 0, hybrid = 0, flagged = [], swaps = [];
const perProduct = {};
for (const c of J) {
  const r = runs[c.product]; if (!r || !c.llm) continue;
  const items = (r.listings[c.site] || []).map(listing);
  n++; if (ok(c.llm)) llm++;
  // 1. variant check on Claude's pick
  const pick = items.find((x) => x.id === c.llm.answer);
  if (pick) { const v = M.variantCheck(c.query, pick); if (!v.ok) flagged.push([c.query, c.site, pick.title.slice(0, 60), c.llm.verdict, v.hard[0]]); }
  // 2. Rules first (same rule as surePick() in compare.js)
  const m = M.pick(c.query, items), b = m.best;
  let isSure = false;
  if (b && b.score >= 0.9 && !b.sponsored && b.available !== false && M.brandCheck(c.query, b).verified) {
    const v = M.variantCheck(c.query, b);
    isSure = v.ok && !v.soft.length && !m.matches.some((x) => x !== b && x.score >= b.score - 0.1 && !M.sameProduct(c.query, b, x));
  }
  const p = perProduct[c.product] || (perProduct[c.product] = { sites: 0, sure: 0 });
  if (items.length) { p.sites++; if (isSure) p.sure++; }
  let h = ok(c.llm);
  if (isSure) {
    sure++;
    const right = c.rules && c.rules.answer === b.id ? ok(c.rules) : b.id === c.llm.answer ? ok(c.llm) : c.agent && c.agent.answer === b.id ? ok(c.agent) : false;
    if (right) sureRight++;
    h = right;
  }
  if (h) hybrid++;
  // 3. cheaper listing of the same product
  if (pick && ok(c.llm)) {
    const qa = M.analyzeQuery(c.query);
    const cheaper = items.filter((x) => x !== pick && x.price > 0 && x.price < pick.price && x.available && M.scoreItem(qa, x).isMatch &&
      M.brandCheck(c.query, x).verified && M.variantCheck(c.query, x).ok && M.sameProduct(c.query, pick, x));
    if (cheaper.length) swaps.push([c.query, c.site, pick.price, Math.min(...cheaper.map((x) => x.price))]);
  }
}
const skipped = Object.values(perProduct).filter((p) => p.sites && p.sure === p.sites).length;
console.log('Sites judged:', n);
console.log('Variant check flags', flagged.length, 'Claude picks:'); flagged.forEach((f) => console.log('  ', f.join(' | ')));
console.log('Rules first: sure on', sure, 'sites,', sureRight, 'of them right; accuracy', llm + '/' + n, '(Claude alone) ->', hybrid + '/' + n, '(Rules first); whole Claude calls skipped:', skipped + '/' + Object.keys(perProduct).length);
console.log('Cheaper same-product listings found:', swaps.length, swaps);
