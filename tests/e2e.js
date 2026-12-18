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
  const mock = cp.spawn('python3', [path.join(__dirname, 'mock_api.py'), String(MOCK_PORT), '/tmp/pcai-mock.log'], { stdio: 'ignore' });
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
  const errors = [];
  const results = {};
  try {
    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 15000 });
    const id = sw.url().split('/')[2];
    results.id = id;
    console.log('extension id', id, id === 'igcmfadgokmcnledogjhnfmdiipifkkl' ? '(fixed ID ok)' : '(UNEXPECTED)');
    await sleep(1500);
    for (const p of ctx.pages()) if (/options\.html/.test(p.url())) await p.close();   // welcome tab

    // settings page: connection check
    const opt = await ctx.newPage();
    opt.on('pageerror', (e) => errors.push('options: ' + e.message));
    await opt.goto(`chrome-extension://${id}/options.html`);
    for (let i = 0; i < 60; i++) { if (!/Checking/.test(await opt.$eval('#connState', (s) => s.textContent))) break; await sleep(500); }
    results.conn = await opt.$eval('#connState', (s) => s.textContent);
    console.log('settings connection:', results.conn, '|', (await opt.$eval('#connInfo', (d) => d.innerText)).replace(/\n/g, ' '));
    await opt.screenshot({ path: OUT + '/options.png', fullPage: true });

    // LLM mode
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push('compare: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    await page.goto(`chrome-extension://${id}/compare.html?q=${encodeURIComponent('boAt Airdopes 141')}&mode=llm&rf=0`);
    await waitRun(page);
    results.llm = await snapshot(page);
    console.log('\nLLM MODE', JSON.stringify(results.llm, null, 1));
    await page.screenshot({ path: OUT + '/compare-llm.png', fullPage: true });

    // agent mode
    await page.goto(`chrome-extension://${id}/compare.html?q=${encodeURIComponent('boAt Airdopes 141')}&mode=agent`);
    await waitRun(page);
    results.agent = await snapshot(page);
    console.log('\nAGENT MODE', JSON.stringify(results.agent, null, 1));
    await page.screenshot({ path: OUT + '/compare-agent.png', fullPage: true });

    // Stop while the agent waits on a slow API response
    await page.goto(`chrome-extension://${id}/compare.html?q=${encodeURIComponent('slowtest earbuds')}&mode=agent`);
    for (let i = 0; i < 40; i++) { if (await page.$eval('#stop', (b) => !b.hidden)) break; await sleep(250); }
    await sleep(1500);
    await page.click('#stop');
    const stopState = await waitRun(page, 40000);
    results.stop = await snapshot(page);
    console.log('\nSTOP', stopState, results.stop.log.slice(-3));

    // usage page
    const use = await ctx.newPage();
    use.on('pageerror', (e) => errors.push('usage: ' + e.message));
    await use.goto(`chrome-extension://${id}/usage.html`);
    await sleep(800);
    results.usageRows = await use.$$eval('#runs tbody tr', (t) => t.map((r) => r.innerText.replace(/\s+/g, ' ')));
    results.tiles = await use.$$eval('.tile', (t) => t.map((x) => x.innerText.replace(/\n/g, ' ')));
    results.breakdown = await use.$$eval('#breakdown tbody tr', (t) => t.map((r) => r.innerText.replace(/\s+/g, ' ')));
    console.log('\nUSAGE rows', results.usageRows, '\ntiles', results.tiles, '\nbreakdown', results.breakdown);
    await use.screenshot({ path: OUT + '/usage.png', fullPage: true });

    // popup estimate
    const pop = await ctx.newPage();
    pop.on('pageerror', (e) => errors.push('popup: ' + e.message));
    await pop.goto(`chrome-extension://${id}/popup.html`);
    await sleep(600);
    results.popup = await pop.$eval('body', (b) => b.innerText.replace(/\n+/g, ' | '));
    console.log('\nPOPUP', results.popup);
    await pop.setViewportSize({ width: 360, height: 520 });
    await pop.screenshot({ path: OUT + '/popup.png' });

    // daily limit blocks a new search
    await use.evaluate(() => chrome.storage.local.get('settings').then(({ settings }) =>
      chrome.storage.local.set({ settings: Object.assign({}, settings, { dailyBudgetUsd: 0.000001 }) })));
    await page.goto(`chrome-extension://${id}/compare.html?q=${encodeURIComponent('boAt Airdopes 141')}&mode=llm&rf=0`);
    results.limit = await waitRun(page, 15000);
    console.log('\nDAILY LIMIT state:', results.limit);

    // accuracy-test runner: 2 products x 2 modes, one of them hits a rate limit first
    await use.evaluate(() => chrome.storage.local.get('settings').then(({ settings }) =>
      chrome.storage.local.set({ settings: Object.assign({}, settings, { dailyBudgetUsd: 2 }) })));
    const at = await ctx.newPage();
    at.on('pageerror', (e) => errors.push('aitest: ' + e.message));
    await at.goto(`chrome-extension://${id}/aitest.html?backoffScale=0.01`);
    await at.fill('#products', 'boAt Airdopes 141 | Electronics\nlimitstorm earbuds | Electronics');
    await at.fill('#delay', '0');
    await at.click('#start');
    for (let i = 0; i < 200; i++) { if (/Finished|Paused/.test(await at.$eval('#state', (s) => s.textContent))) break; await sleep(700); }
    results.aitest = await at.evaluate(() => chrome.storage.local.get('aitest').then(({ aitest }) => ({
      next: aitest.next, total: aitest.plan.length, waits: aitest.limitWaits,
      rows: aitest.results.map((r) => [r.q, r.mode, r.status, r.attempt, r.usage && r.usage.total, Object.values(r.sites || {}).map((x) => x.status + (x.rules ? '/rules:' + (x.rules.id) : '')).join(' ')].join(' | ')),
      events: aitest.events.map((e) => e.text) })));
    console.log('\nACCURACY TEST', JSON.stringify(results.aitest, null, 1));
    await at.screenshot({ path: OUT + '/aitest.png', fullPage: true });
    const resultsFile = path.join(EXT, 'test-results', 'ai-test-results.json');
    results.file = fs.existsSync(resultsFile) ? JSON.parse(fs.readFileSync(resultsFile, 'utf8')).results.length : -1;
    console.log('results file rows:', results.file);

    const tabsLeft = ctx.pages().filter((p) => /flipkart|myntra|meesho|ajio/.test(p.url())).length;
    console.log('site tabs left open:', tabsLeft);
    console.log('errors:', errors.length ? errors : 'none');

    const L = results.llm, A = results.agent;
    const has = (snap, site, re) => snap.cards.some((c) => c.startsWith(site) && re.test(c));
    const checks = {
      fixedId: id === 'igcmfadgokmcnledogjhnfmdiipifkkl',
      connected: results.conn === 'Connected',
      llmDone: L.state === 'Done',
      llmFlipkart: has(L, 'Flipkart', /Found.*1,099/),
      llmMyntra: has(L, 'Myntra', /Lowest price.*849/),
      llmMeesho: has(L, 'Meesho', /Not found/),
      llmAjio: has(L, 'Ajio', /949.*instead of ₹999/),
      llmCost: /\$0\.\d+/.test(L.meter) && !/mIn=—/.test(L.meter),
      agentDone: A.state === 'Done',
      agentTools: A.log.some((l) => /Searching Flipkart/.test(l)) && A.log.some((l) => /Opening product page/.test(l)) && A.log.some((l) => /submitted/.test(l)),
      agentPagePrice: has(A, 'Flipkart', /Product page shows ₹1,049/),
      agentMyntra: has(A, 'Myntra', /Lowest price.*849/),
      agentAjio: has(A, 'Ajio', /949/),
      stopped: /Stopped|Problem/.test(results.stop.state),
      ledger: results.usageRows.length === 3,
      dailyLimit: results.limit === 'Limit reached',
      tabsClosed: tabsLeft === 0,
      aitestDone: results.aitest.next === 4 && results.aitest.total === 4,
      aitestLimitWait: results.aitest.waits >= 1 && results.aitest.rows.every((r) => / ok \|/.test(r)),
      aitestFile: results.file === 4,
      noErrors: errors.length === 0
    };
    console.log('\nCHECKS', checks);
    const ok = Object.values(checks).every(Boolean);
    console.log(ok ? 'E2E PASSED' : 'E2E FAILED');
    process.exitCode = ok ? 0 : 1;
  } finally {
    await ctx.close();
    srv.close();
    mock.kill();
  }
})().catch((e) => { console.error(e); process.exit(2); });
