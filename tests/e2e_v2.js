// v2 end-to-end: streaming + validation + retry. Shares the fixture setup of e2e.js.
// End-to-end check of the AI extension with the REAL Claude CLI, pointed at tests/mock_api.py instead of Anthropic,
// and fixture marketplace pages served locally (Chrome maps the three domains to 127.0.0.1).
// Covers: native host registration, hello/auth, LLM mode, agent mode with browser tools, Stop, usage ledger,
// daily limit, settings and popup. Usage: node tests/e2e.js   (needs root for port 443, certs in /tmp/pwtest)
const path = require('path'), fs = require('fs'), os = require('os'), cp = require('child_process');
const { chromium } = require(process.env.PW || '/tmp/pwtest/node_modules/playwright-core');

const EXT = path.resolve(__dirname, '..');
const OUT = process.env.OUT || '/tmp/pcai-shots';
const MOCK_PORT = 8766;
fs.mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------- fixture pages
const flipkart = `<!doctype html><html><head><title>Flipkart</title></head><body><div id="c">
${[
  ['ACC1', 'boAt Airdopes Plus 421 ANC,35dB ANC,4 Mics', '₹1,399', '₹4,499', true],
  ['ACC2', 'boAt Airdopes 141 Bluetooth Headset (Bold Black, True Wireless)', '₹1,099', '₹4,490', false],
  ['ACC3', 'Silicone Case Cover for boAt Airdopes 141', '₹199', '₹999', false]
].map(([id, t, p, m, ad]) => `<div data-id="${id}"><div><a href="/x-${id.toLowerCase()}/p/itm${id}?pid=${id}&lid=1"><img alt="${t}"></a>
 <a title="${t}" href="/x-${id.toLowerCase()}/p/itm${id}?pid=${id}">${t.slice(0, 40)}...</a>
 <div><span>4.1</span><span>(12,345)</span></div>
 <a href="/x/p/itm${id}"><div class="row"><div>${p}</div><div>${m}</div><div>70% off</div></div></a>${ad ? '<div>Ad</div>' : ''}</div></div>`).join('\n')}
</div></body></html>`;
const flipkartProduct = `<!doctype html><html><head><title>boAt Airdopes 141</title>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"boAt Airdopes 141 Bluetooth Headset","offers":{"@type":"Offer","price":"1049","priceCurrency":"INR","availability":"http://schema.org/InStock"},"aggregateRating":{"ratingValue":"4.1"}}</script>
</head><body><main><h1>boAt Airdopes 141 Bluetooth Headset (Bold Black, True Wireless)</h1><div>₹1,049 ₹4,490 76% off</div><p>42 hours playback, ENx tech, IPX4.</p></main></body></html>`;
const myx = { searchData: { results: { totalCount: 2, products: [
  { productName: 'boAt Airdopes 141 Gen 2 TWS Earbuds', brand: 'boAt', price: 849, mrp: 3990, rating: 4.12, ratingCount: 210,
    landingPageUrl: 'headphones/boat/boat-airdopes-141-gen-2-tws-earbuds/123/buy', isPLA: false },
  { productName: 'Noise Buds VS102 TWS', brand: 'Noise', price: 899, mrp: 2999, rating: 4, ratingCount: 50,
    landingPageUrl: 'headphones/noise/noise-buds/456/buy', isPLA: false }
] } } };
const myntra = `<!doctype html><html><head><title>Myntra</title><script>window.__myx = ${JSON.stringify(myx)};</script></head><body></body></html>`;
const meesho = `<!doctype html><html><head><title>Meesho</title></head><body><div id="root"></div><script>
setTimeout(function(){ document.getElementById('root').innerHTML =
 '<a href="/wireless-earbuds-bluetooth/p/abc"><div><img alt="Trendy Earbuds"><p>Trendy Earbuds</p><div><h5>₹299 </h5></div><span>4.0</span><span>120 Reviews</span></div></a>' +
 '<a href="/boat-airdopes-141-silicone-case-cover/p/def"><div><img alt="Case Cover"><p>Earbuds Case Cover</p><div><h5>₹149 </h5></div></div></a>'; }, 1200);
</script></body></html>`;

const ajio = `<!doctype html><html><head><title>AJIO</title></head><body><div class="grid">
${[
  ['469581234', 'boAt', 'Airdopes 141 TWS Earbuds with 42H Playtime', '₹999', '₹4,490'],
  ['469581299', 'boAt', 'Airdopes 141 Silicone Case Cover', '₹249', '₹599'],
  ['469581377', 'boAt', 'Airdopes 141 Bluetooth TWS Earbuds 42H Playtime', '₹949', '₹4,490'],
  ['469581400', 'boAt', 'Airdopes 141 TWS Earbuds (Pack of 2)', '₹1,799', '₹8,980']
].map(([id, b, n, p, m]) => `<div class="item rilrtl-products-list__item"><a class="rilrtl-products-list__link" href="/boat-${n.toLowerCase().replace(/[^a-z0-9]+/g, '-')}/p/${id}_black">
 <div class="brand"><strong>${b}</strong></div><div class="nameCls">${n}</div>
 <div class="price"><strong>${p}</strong></div><span class="orginal-price">${m}</span></a></div>`).join('\n')}
</div></body></html>`;

function startFixtureServer() {
  const https = require('https');
  const dir = process.env.CERTS || '/tmp/pwtest';
  const srv = https.createServer({ key: fs.readFileSync(dir + '/key.pem'), cert: fs.readFileSync(dir + '/cert.pem') }, (req, res) => {
    const host = (req.headers.host || '').split(':')[0];
    let body = null;
    if (host === 'www.flipkart.com') body = /\/p\//.test(req.url) ? flipkartProduct : flipkart;
    else if (host === 'www.myntra.com') body = myntra;
    else if (host === 'www.meesho.com') body = meesho;
    else if (host === 'www.ajio.com') body = ajio;
    res.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    res.end(body || 'not found');
  });
  return new Promise((r) => srv.listen(443, '127.0.0.1', () => r(srv)));
}

// ---------------------------------------------------------------- helper registration (what install.py does)
function registerHost(udd) {
  const launcher = path.join(os.tmpdir(), 'pcai-host-launcher.sh');
  fs.writeFileSync(launcher, `#!/bin/sh\nexec "${process.env.PYTHON || 'python3'}" "${EXT}/host/pc_host.py" "$@"\n`);
  fs.chmodSync(launcher, 0o755);
  const dir = path.join(udd, 'NativeMessagingHosts');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'com.pricecompare.claude.json'), JSON.stringify({
    name: 'com.pricecompare.claude', description: 'test', path: launcher, type: 'stdio',
    allowed_origins: ['chrome-extension://igcmfadgokmcnledogjhnfmdiipifkkl/'] }));
  const cfg = path.join(os.tmpdir(), 'pcai-e2e-config.json');
  fs.writeFileSync(cfg, JSON.stringify({ env: {
    ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + MOCK_PORT, ANTHROPIC_API_KEY: 'sk-ant-test-not-real',
    DISABLE_TELEMETRY: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_MAX_RETRIES: '1' } }));
  return cfg;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitRun(page, maxMs = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    const st = await page.$eval('#runState', (s) => s.textContent).catch(() => '');
    if (/Done|Problem|Stopped|Not connected|Limit/.test(st)) return st;
    await sleep(400);
  }
  return 'timeout';
}
async function snapshot(page) {
  return page.evaluate(() => ({
    state: document.querySelector('#runState').textContent,
    summary: document.querySelector('#summary').innerText.replace(/\n+/g, ' | '),
    cards: [...document.querySelectorAll('.card')].map((c) => [c.querySelector('.site').textContent, c.querySelector('.state').textContent,
      (c.querySelector('.price') || {}).textContent || '', ((c.querySelector('.why') || {}).textContent || '').slice(0, 90),
      ((c.querySelector('.note') || {}).textContent || '')].join(' / ')),
    meter: ['mIn', 'mOut', 'mCr', 'mCw', 'mTot', 'mCost', 'mTurns', 'mTime'].map((id) => id + '=' + document.getElementById(id).textContent).join(' '),
    costLabel: document.getElementById('costLabel').textContent,
    log: [...document.querySelectorAll('#log li')].map((li) => li.innerText.replace(/\n/g, ' '))
  }));
}


(async () => {
  const mock = cp.spawn('python3', [path.join(__dirname, 'mock_api.py'), String(MOCK_PORT), '/tmp/pcai-mock.log'],
    { stdio: 'ignore', env: Object.assign({}, process.env, { MOCK_CHUNK_DELAY: '0.15' }) });
  const srv = await startFixtureServer();
  const udd = fs.mkdtempSync(path.join(os.tmpdir(), 'pcai-udd-'));
  const cfg = registerHost(udd);
  await sleep(500);
  const ctx = await chromium.launchPersistentContext(udd, {
    executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: false,
    env: Object.assign({}, process.env, { PC_HOST_CONFIG: cfg }),
    args: ['--headless=new', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-sandbox',
      '--no-proxy-server', '--ignore-certificate-errors',
      '--host-resolver-rules=MAP www.flipkart.com 127.0.0.1, MAP www.myntra.com 127.0.0.1, MAP www.meesho.com 127.0.0.1, MAP www.ajio.com 127.0.0.1'],
    viewport: { width: 1360, height: 960 }
  });
  const errors = [], checks = {};
  try {
    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 15000 });
    const id = sw.url().split('/')[2];
    await sleep(1500);
    for (const p of ctx.pages()) if (/options\.html/.test(p.url())) await p.close();
    await sw.evaluate(() => chrome.storage.local.set({ settings: { sites: { flipkart: true, myntra: true, meesho: true, ajio: true } } }));
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push('compare: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

    // 1. a good reply, watched while it streams
    await page.goto(`chrome-extension://${id}/compare.html?q=${encodeURIComponent('boAt Airdopes 141')}&mode=llm&rf=0`);
    let mid = null;
    for (let i = 0; i < 300 && !mid; i++) {
      const len = await page.$eval('#liveText', (e) => e.textContent.length).catch(() => 0);
      if (len > 120) { mid = len; await page.screenshot({ path: OUT + '/v2-streaming.png' }); }
      await sleep(100);
    }
    const st1 = await waitRun(page);
    const s1 = await page.evaluate(() => ({ live: document.querySelector('#liveText').textContent, val: document.querySelector('#valState').innerText,
      log: [...document.querySelectorAll('#log li')].map((li) => li.innerText.replace(/\n/g, ' ')) }));
    await page.screenshot({ path: OUT + '/v2-valid.png', fullPage: true });
    console.log('GOOD', st1, '| streamed chars seen mid-run:', mid, '| final', s1.live.length, '|', s1.val.replace(/\n/g, ' '));
    checks.streamedMidRun = !!mid && mid < s1.live.length;
    checks.goodValidFirstTry = /Reply 1 valid/.test(s1.val) && !/Reply 2/.test(s1.val) && st1 === 'Done';

    // 2. first reply breaks the schema -> retry with the errors
    await page.goto(`chrome-extension://${id}/compare.html?q=${encodeURIComponent('badjson boAt Airdopes 141')}&mode=llm&rf=0`);
    const st2 = await waitRun(page);
    const s2 = await page.evaluate(() => ({ val: document.querySelector('#valState').innerText, title: document.querySelector('#liveTitle').textContent,
      cards: [...document.querySelectorAll('.card')].map((c) => c.innerText.replace(/\n+/g, ' / ').slice(0, 120)),
      log: [...document.querySelectorAll('#log li')].map((li) => li.innerText.replace(/\n/g, ' ')) }));
    await page.screenshot({ path: OUT + '/v2-retry.png', fullPage: true });
    console.log('BAD', st2, '\n ', s2.val.replace(/\n/g, ' | '), '\n ', s2.log.filter((l) => /valid|Retry/i.test(l)).join('\n  '));
    checks.retryRan = /Reply 1 invalid/.test(s2.val) && /Reply 2 valid/.test(s2.val) && st2 === 'Done';
    checks.errorsNamed = /confidence must be one of/.test(s2.val) && /unexpected field "price"/.test(s2.val);
    const retryReq = fs.readFileSync('/tmp/pcai-mock.log', 'utf8');
    checks.cardsAnswered = s2.cards.length === 4 && s2.cards.every((c) => !/waiting|choosing/i.test(c));

    // 3. reply that is not even JSON -> retry
    await page.goto(`chrome-extension://${id}/compare.html?q=${encodeURIComponent('brokenjson boAt Airdopes 141')}&mode=llm&rf=0`);
    const st3 = await waitRun(page);
    const v3 = await page.$eval('#valState', (e) => e.innerText);
    console.log('BROKEN', st3, '|', v3.replace(/\n/g, ' | '));
    checks.brokenRetried = /not valid JSON|no JSON object/.test(v3) && /Reply 2 valid/.test(v3);

    // 5. v2.1 Rules mode: two Ajio listings of the same earbuds -> the cheaper one is shown
    await page.goto(`chrome-extension://${id}/compare.html?q=${encodeURIComponent('boAt Airdopes 141')}&mode=rules`);
    await waitRun(page);
    const cards5 = await page.$$eval('.card', (cs) => cs.map((c) => c.innerText.replace(/\n+/g, ' / ')));
    const aj5 = cards5.find((c) => c.startsWith('Ajio')) || '';
    console.log('RULES Ajio:', aj5.slice(0, 260));
    checks.cheaperSameProduct = /949/.test(aj5) && /instead of ₹999/.test(aj5);
    checks.packNotPicked = !/Pack of 2/.test(aj5);

    // 6. v2.1 Rules first: Ajio is clear-cut, so only the other sites go to Claude
    await page.goto(`chrome-extension://${id}/compare.html?q=${encodeURIComponent('boAt Airdopes 141')}&mode=llm&rf=1`);
    const st6 = await waitRun(page);
    const s6 = await page.evaluate(() => ({ log: [...document.querySelectorAll('#log li')].map((li) => li.innerText.replace(/\n/g, ' ')),
      sum: document.querySelector('#summary').innerText, cards: [...document.querySelectorAll('.card')].map((c) => c.innerText.replace(/\n+/g, ' / ')) }));
    console.log('RULES FIRST', st6, '|', s6.log.filter((l) => /Rules|Sending/.test(l)).join(' || '), '|', s6.sum.replace(/\n/g, ' '));
    await page.screenshot({ path: OUT + '/v21-rules-first.png', fullPage: true });
    checks.rulesFirstSkipsSure = s6.log.some((l) => /Ajio: Rules is sure/.test(l)) && /only the other sites went to Claude|not called/.test(s6.sum);
    checks.ajioAnsweredByRules = (s6.cards.find((c) => c.startsWith('Ajio')) || '').includes('Rules:') && s6.log.some((l) => /^Sending|Sending \d+ listings/.test(l));

    // 7. v2.1 a pick that is a multi-pack is shown as a different variant and not counted
    await page.goto(`chrome-extension://${id}/compare.html?q=${encodeURIComponent('pickpack boAt Airdopes 141')}&mode=llm&rf=0`);
    await waitRun(page);
    const s7 = await page.evaluate(() => ({ sum: document.querySelector('#summary').innerText,
      cards: [...document.querySelectorAll('.card')].map((c) => c.innerText.replace(/\n+/g, ' / ')) }));
    const aj7 = s7.cards.find((c) => c.startsWith('Ajio')) || '';
    console.log('VARIANT Ajio:', aj7.slice(0, 220), '| summary:', s7.sum.replace(/\n/g, ' '));
    await page.screenshot({ path: OUT + '/v21-variant.png', fullPage: true });
    checks.variantFlagged = /Different variant/.test(aj7) && /pack of 2/i.test(aj7) && /Not counted: Ajio/.test(s7.sum);

    // 4. test record carries the validation
    const usage = await sw.evaluate(async () => (await chrome.storage.local.get('usageLog'))['usageLog'] || []);
    console.log('ledger runs', usage.length, usage.slice(-1).map((r) => [r.query, r.model, r.costUsd, r.turns]));
    const badRun = usage.find((r) => /badjson/.test(r.query || ''));
    checks.ledgerCountsBothCalls = !!badRun && badRun.turns >= 2;
  } catch (e) {
    errors.push('test: ' + (e.stack || e));
  } finally {
    await ctx.close().catch(() => {});
    mock.kill(); srv.close && srv.close();
  }
  checks.noErrors = !errors.length;
  console.log('errors:', errors.length ? errors : 'none');
  console.log('CHECKS', checks);
  console.log(Object.values(checks).every(Boolean) ? 'E2E V2 PASSED' : 'E2E V2 FAILED');
  process.exit(0);
})();
