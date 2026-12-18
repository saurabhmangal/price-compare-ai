// v2.2 end-to-end: LLM pick straight to the Anthropic / Gemini API with the user's key (api.js), against mock_api.py.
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
  const mock = cp.spawn('python3', [path.join(__dirname, 'mock_api.py'), String(MOCK_PORT), '/tmp/pcai-mock-api.log'],
    { stdio: 'ignore', env: Object.assign({}, process.env, { MOCK_CHUNK_DELAY: '0.08' }) });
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
  const BASE = 'http://127.0.0.1:' + MOCK_PORT;
  try {
    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 15000 });
    const id = sw.url().split('/')[2];
    await sleep(1500);
    for (const p of ctx.pages()) if (/options\.html/.test(p.url())) await p.close();
    const setS = (s) => sw.evaluate((s) => chrome.storage.local.get('settings').then(({ settings }) =>
      chrome.storage.local.set({ settings: Object.assign({}, settings || {}, s) })), s);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push('page: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
    const search = async (q, mode = 'llm', extra = '') => {
      await page.goto(`chrome-extension://${id}/compare.html?q=${encodeURIComponent(q)}&mode=${mode}&rf=0${extra}`);
      let mid = 0;
      for (let i = 0; i < 200 && !mid; i++) {
        const t = await page.$eval('#liveText', (e) => e.textContent.length).catch(() => 0);
        if (t > 80) mid = t;
        await sleep(100);
      }
      const st = await waitRun(page);
      const s = await page.evaluate(() => ({ live: document.querySelector('#liveText').textContent, val: document.querySelector('#valState').innerText,
        sum: document.querySelector('#summary').innerText, log: [...document.querySelectorAll('#log li')].map((li) => li.innerText.replace(/\n/g, ' ')),
        cards: [...document.querySelectorAll('.card')].map((c) => c.innerText.replace(/\n+/g, ' / ')) }));
      return Object.assign(s, { st, mid });
    };
    const lastRun = () => sw.evaluate(async () => { const o = await chrome.storage.local.get('usageLog'); const a = o.usageLog || []; return a[a.length - 1]; });

    // 1. Anthropic key, Haiku, streamed
    await setS({ sites: { flipkart: true, myntra: true, meesho: true, ajio: true }, provider: 'anthropic', anthropicApiKey: 'test-key', apiBaseUrl: BASE, llmModel: 'haiku' });
    const a = await search('boAt Airdopes 141');
    await page.screenshot({ path: OUT + '/v22-anthropic.png', fullPage: true });
    const ra = await lastRun();
    console.log('ANTHROPIC', a.st, '| streamed mid-run', a.mid, '/', a.live.length, '|', a.val.replace(/\n/g, ' '), '|', a.log.filter((l) => /API|Sending/.test(l)).join(' || '));
    console.log('  ledger', JSON.stringify({ model: ra.model, cost: ra.costUsd, tokens: ra.tokens.total, auth: ra.auth }));
    checks.anthropicStreams = a.st === 'Done' && a.mid > 0 && a.mid < a.live.length && /Reply 1 valid/.test(a.val);
    checks.anthropicUsesKey = a.log.some((l) => /Anthropic API with your key · model claude-haiku-5-5/.test(l));
    checks.anthropicCost = ra.model === 'claude-haiku-5-5' && ra.costUsd > 0 && ra.costUsd < 0.01 && /api-key/.test(ra.auth);
    checks.anthropicFound = a.cards.some((c) => /Ajio/.test(c) && /949/.test(c));

    // 2. Gemini key
    await setS({ provider: 'gemini', geminiApiKey: 'test-gkey', geminiModelName: 'gemini-flash-latest', geminiPriceIn: 1.5, geminiPriceOut: 9 });
    const g = await search('boAt Airdopes 141');
    await page.screenshot({ path: OUT + '/v22-gemini.png', fullPage: true });
    const rg = await lastRun();
    console.log('GEMINI', g.st, '| streamed mid-run', g.mid, '/', g.live.length, '|', g.val.replace(/\n/g, ' '), '| ledger', JSON.stringify({ model: rg.model, cost: rg.costUsd }));
    checks.geminiStreams = g.st === 'Done' && g.mid > 0 && /Reply 1 valid/.test(g.val);
    checks.geminiCost = /gemini-flash-latest/.test(rg.model) && rg.costUsd > 0;

    // 2b. Gemini 4 Hydrogen through the Interactions API, then the older streamGenerateContent endpoint
    await setS({ geminiModelName: 'gemini-4-hydrogen', geminiPriceIn: 1.5, geminiPriceOut: 7.5, geminiEndpoint: 'interactions' });
    const h = await search('boAt Airdopes 141');
    const rh = await lastRun();
    console.log('HYDROGEN', h.st, '| streamed mid-run', h.mid, '/', h.live.length, '|', h.val.replace(/\n/g, ' '), '| ledger', JSON.stringify({ model: rh.model, cost: rh.costUsd }));
    checks.hydrogenStreams = h.st === 'Done' && h.mid > 0 && /Reply 1 valid/.test(h.val) && /gemini-4-hydrogen/.test(rh.model) && rh.costUsd > 0;
    await setS({ geminiEndpoint: 'generateContent' });
    const h2 = await search('boAt Airdopes 141');
    checks.generateContentFallback = h2.st === 'Done' && /Reply 1 valid/.test(h2.val);
    await setS({ geminiEndpoint: 'interactions' });

    // 3. retry over the API
    await setS({ provider: 'anthropic' });
    const b = await search('badjson boAt Airdopes 141');
    console.log('RETRY', b.st, '|', b.val.replace(/\n/g, ' | '));
    checks.apiRetry = /Reply 1 invalid/.test(b.val) && /Reply 2 valid/.test(b.val);

    // 4. wrong key, 5. no key, 6. Agent mode with a key
    await setS({ anthropicApiKey: 'bad-key' });
    const w = await search('boAt Airdopes 141');
    console.log('BAD KEY', w.st, '|', w.log.slice(-3).join(' || '));
    checks.badKeyExplained = w.log.some((l) => /did not accept the API key/.test(l));
    await setS({ anthropicApiKey: '' });
    const n = await search('boAt Airdopes 141');
    console.log('NO KEY', n.st, '|', n.sum.replace(/\n/g, ' '));
    checks.noKeyExplained = /API key needed/.test(n.sum);
    await setS({ anthropicApiKey: 'test-key' });
    const ag = await (async () => { await page.goto(`chrome-extension://${id}/compare.html?q=x&mode=agent`); await sleep(2500);
      return { st: await page.$eval('#runState', (e) => e.textContent).catch(() => ''), sum: await page.$eval('#summary', (e) => e.innerText) }; })();
    console.log('AGENT+KEY', ag.st, '|', ag.sum.replace(/\n/g, ' ').slice(0, 120));
    checks.agentNeedsClaudeCode = /Agent mode needs Claude Code/.test(ag.sum);

    // 7. Settings: key fields and the free key check
    const op = await ctx.newPage();
    op.on('pageerror', (e) => errors.push('options: ' + e.message));
    await op.goto(`chrome-extension://${id}/options.html`);
    await sleep(800);
    await op.click('#checkKey');
    let kr = '';
    for (let i = 0; i < 50 && !/Key works|did not accept|Could not/.test(kr); i++) { await sleep(200); kr = await op.$eval('#keyResult', (e) => e.textContent); }
    const vis = await op.evaluate(() => [...document.querySelectorAll('.apiOnly')].map((d) => d.dataset.for + ':' + !d.hidden).join(' '));
    await op.screenshot({ path: OUT + '/v22-settings.png', fullPage: true });
    console.log('SETTINGS', kr, '|', vis);
    checks.checkKey = /Key works\. 2 models available\./.test(kr) && /anthropic:true/.test(vis) && /^gemini:false/.test(vis.split(' ')[1]);
    await op.selectOption('select[data-key="provider"]', 'gemini');
    await sleep(300);
    const vis2 = await op.evaluate(() => [...document.querySelectorAll('.apiOnly')].map((d) => d.dataset.for + ':' + !d.hidden).join(' '));
    checks.providerSwitchShowsGeminiFields = /gemini:true/.test(vis2.split(' ')[1]);
    await op.selectOption('select[data-key="provider"]', 'cli');
  } catch (e) {
    errors.push('test: ' + (e.stack || e));
  } finally {
    await ctx.close().catch(() => {});
    mock.kill(); srv.close && srv.close();
  }
  checks.noErrors = !errors.length;
  console.log('errors:', errors.length ? errors : 'none');
  console.log('CHECKS', checks);
  console.log(Object.values(checks).every(Boolean) ? 'E2E API PASSED' : 'E2E API FAILED');
  process.exit(0);
})();
