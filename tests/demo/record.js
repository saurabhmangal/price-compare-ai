// Records the simulated v2.2 demo: the real extension (from the repo) in Chrome, LLM pick through the API-key mode,
// answered by tests/mock_api.py (stand-in AI), shop pages from shops.js. Writes timestamped JPEG frames per scene.
const path = require('path'), fs = require('fs'), os = require('os'), cp = require('child_process');
const { chromium } = require('/tmp/pwtest/node_modules/playwright-core');
const shops = require('./shops.js');
const EXT = '/home/claude/gh-repo';
const OUT = '/home/claude/demo-v2/frames';
const PORT = 8767;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.rmSync(OUT, { recursive: true, force: true });

async function scene(page, name, fn, fps = 6) {
  const dir = path.join(OUT, name); fs.mkdirSync(dir, { recursive: true });
  const shots = []; let on = true; const t0 = Date.now();
  const grab = (async () => {
    while (on) {
      const t = Date.now() - t0;
      const f = path.join(dir, String(shots.length).padStart(5, '0') + '.jpg');
      try { await page.screenshot({ path: f, type: 'jpeg', quality: 90 }); shots.push([f, t]); } catch (e) { /* page navigating */ }
      const wait = 1000 / fps - (Date.now() - t0 - t);
      if (wait > 0) await sleep(wait);
    }
  })();
  await fn();
  on = false; await grab;
  fs.writeFileSync(path.join(dir, 'times.json'), JSON.stringify(shots.map(([f, t]) => [path.basename(f), t])));
  console.log(name, shots.length, 'frames', Math.round((Date.now() - t0) / 1000) + 's');
}

(async () => {
  const mock = cp.spawn('python3', [EXT + '/tests/mock_api.py', String(PORT), '/tmp/demo-mock.log'],
    { stdio: 'ignore', env: Object.assign({}, process.env, { MOCK_CHUNK_DELAY: '0.11' }) });
  const srv = await shops.start();
  const udd = fs.mkdtempSync(path.join(os.tmpdir(), 'pcai-demo-'));
  await sleep(600);
  const ctx = await chromium.launchPersistentContext(udd, {
    executablePath: '/usr/bin/google-chrome', headless: false,
    args: ['--headless=new', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-sandbox', '--no-proxy-server',
      '--ignore-certificate-errors', '--hide-scrollbars',
      '--host-resolver-rules=MAP www.flipkart.com 127.0.0.1, MAP www.myntra.com 127.0.0.1, MAP www.meesho.com 127.0.0.1, MAP www.ajio.com 127.0.0.1'],
    viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1.2
  });
  const errors = [];
  try {
    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 15000 });
    const id = sw.url().split('/')[2];
    await sleep(1500);
    for (const p of ctx.pages()) if (/options\.html/.test(p.url())) await p.close();
    await sw.evaluate((base) => chrome.storage.local.set({ settings: { sites: { flipkart: true, myntra: true, meesho: true, ajio: true },
      apiBaseUrl: base, llmModel: 'haiku', provider: 'cli', keepTabs: false } }), 'http://127.0.0.1:' + PORT);
    // keep the compare page at the top while it fills in (it scrolls as the live reply grows)
    await ctx.addInitScript(() => { if (/compare\.html/.test(location.href)) setInterval(() => window.scrollTo(0, 0), 50); });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    const ext = (p) => `chrome-extension://${id}/${p}`;
    const waitDone = async (max = 120) => {
      for (let i = 0; i < max * 4; i++) {
        const s = await page.$eval('#runState', (e) => e.textContent).catch(() => '');
        if (/^(Done|Stopped|Problem|Failed)/.test(s)) return s;
        await sleep(250);
      }
      return 'timeout';
    };

    // 1. Settings: anyone can connect their own key
    await page.goto(ext('options.html'));
    await sleep(800);
    await scene(page, '1-settings', async () => {
      await sleep(1500);
      await page.selectOption('select[data-key="provider"]', 'anthropic'); await sleep(900);
      await page.click('input[data-key="anthropicApiKey"]');
      await page.type('input[data-key="anthropicApiKey"]', 'sk-ant-demo-key-0000', { delay: 70 });
      await page.locator('input[data-key="anthropicApiKey"]').dispatchEvent('change'); await sleep(700);
      await page.click('#checkKey'); await sleep(2500);
    });

    // 2. LLM pick on Haiku, streamed, validated
    await scene(page, '2-stream', async () => {
      await page.goto(ext('compare.html?q=' + encodeURIComponent('Sparx Men Sandals') + '&mode=llm&model=haiku&rf=0'));
      console.log('  stream:', await waitDone()); await sleep(3500);
    }, 7);

    // 3. Retry: first reply spoiled on purpose
    await scene(page, '3-retry', async () => {
      await page.goto(ext('compare.html?q=' + encodeURIComponent('American Tourister Backpack') + '&mode=llm&model=haiku&rf=0&demo=retry'));
      console.log('  retry:', await waitDone()); await sleep(4500);
    }, 7);

    // 4. Two-model test, 5 products
    await page.goto(ext('aitest.html'));
    await sleep(800);
    await page.evaluate(() => { document.querySelector('#delay') && (document.querySelector('#delay').value = 1); });
    await scene(page, '4-test', async () => {
      await sleep(1200);
      await page.click('#start');
      for (let i = 0; i < 600; i++) {
        const st = await page.$eval('#runState, #state, .state', (e) => e.textContent).catch(() => '');
        const txt = await page.evaluate(() => document.body.innerText);
        if (/Test finished|Finished/.test(txt) && i > 10) break;
        await sleep(500);
      }
      await sleep(1500);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await sleep(3000);
    }, 3);

    // 5. Usage and cost
    await page.goto(ext('usage.html'));
    await scene(page, '5-usage', async () => { await sleep(4500); await page.evaluate(() => window.scrollBy(0, 400)); await sleep(2500); });

    fs.writeFileSync('/home/claude/demo-v2/test-export.json', JSON.stringify(await sw.evaluate(async () => (await chrome.storage.local.get(null)))));
  } catch (e) { errors.push('record: ' + (e.stack || e)); }
  finally { await ctx.close().catch(() => {}); mock.kill(); srv.close(); }
  console.log('errors:', errors.length ? errors : 'none');
  process.exit(0);
})();
