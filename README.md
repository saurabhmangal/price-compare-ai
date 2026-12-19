# Price Compare AI — Flipkart · Myntra · Meesho · Ajio

![Price Compare AI on four sites](four-sites-banner.png)

A Chrome extension that searches one product on Flipkart, Myntra, Meesho and Ajio and shows the prices side by side.
It can match listings three ways, so you can compare plain code against AI on the same products:

| Mode | How it matches | Setup | Cost |
|---|---|---|---|
| **Rules** | Plain code, no AI | None: install and go | Free |
| **LLM pick** (default) | One Claude call (Haiku by default) picks the right listing on each site; the reply streams in and is checked against a JSON Schema | Claude Code + local helper | ≈ $1.50 per 1,000 searches on Haiku |
| **Agent** | Claude Sonnet searches, re-searches and opens product pages on its own | Claude Code + local helper | ≈ $42 per 1,000 searches |

Companion code for the article *AI Strategy — Without AI?*

## Results: three-model test

Real runs on 18 Dec 2026 (Claude Haiku 5.5 and Sonnet 5.5 through the Claude CLI) and 19 Dec 2026 (Gemini 4 Hydrogen through the
Gemini API with my own key): the same 5 products, each searched on live Flipkart, Myntra, Meesho and Ajio pages, LLM pick on each model.
Every reply is validated against the JSON Schema; a failed reply gets one retry with the validator's errors.

| Model | Success | Valid JSON, first try | Valid JSON, after retry | Retries | Latency / search | First words | Cost / 1,000 searches |
|---|---|---|---|---|---|---|---|
| Claude Haiku 5.5 | 5/5 | 100% | 100% | 0 | 25.9 s | 8.7 s | $2.11 |
| Claude Sonnet 5.5 | 5/5 | 100% | 100% | 0 | 24.6 s | 7.0 s | $33.30 |
| Gemini 4 Hydrogen | 5/5 | 100% | 100% | 0 | 30.3 s | 13.1 s | $25.41 |

None of the three broke the JSON, so the retry was never needed on these runs (it is shown working in the demo video and in
`tests/e2e_v2.js`). Haiku did the same job at about 1/16th of Sonnet's cost and about 1/12th of Hydrogen's. Latency includes
reading the four shopping sites; the model itself took about 11 s (Haiku), 11 s (Sonnet) and 16 s (Hydrogen).
Full table, per-site picks and notes: [RESULTS.md](RESULTS.md).

**What did fail.** Hydrogen's first attempts on 19 Dec (Sparx sandals, then the Aurelia kurta) got no reply at all: one ended in an
error after 2 min 29 s and one was stopped after 2 min 3 s. The cause was the free-tier daily limit on my Gemini key (16 of 20
requests already used), not the JSON. Once the project was on a paid tier the same model answered in about 30 s, and the extension
now stops any request that gets no reply for 90 seconds and says so. A model can also fail by not answering, not only by returning bad JSON.
Video of the 19 Dec run: [docs/price-compare-ai-v2.2-three-model-test.mp4](docs/price-compare-ai-v2.2-three-model-test.mp4).

## What's new in version 2

Version 1 is kept on the [`v1` branch](../../tree/v1). Version 2 changes how LLM pick talks to the model:

- **Streaming.** The helper runs the Claude CLI with `--include-partial-messages` and passes each new piece of text to the page.
  A *Live reply* panel shows the JSON as it is written, and each site card shows its pick as soon as that part arrives
  (marked *checking…* until the whole reply is validated).
- **JSON that follows a schema, checked every time.** Claude writes one JSON object that must follow
  `PCPrompts.LLM_SCHEMA` (`prompts.js`). `schema.js` checks every reply: it must parse, match the schema
  (types, required fields, allowed values, no extra fields) and match the request (only the sites asked for, each once,
  and every `match_id` a real listing id from that site).
- **One retry with the error.** If a reply fails, the extension asks once more and puts the validator's error messages
  and the rejected reply in the prompt. Both attempts are shown on the page and counted in tokens and cost.
  If the retry also fails, nothing from that reply is shown.
- **Two-model test.** The Accuracy test page runs LLM pick on several models (default `haiku, sonnet`) and records
  success, valid-JSON rate (first try and after the retry), retries, latency, time to first words and cost.
  `python tests/make_results.py test-results/ai-test-results.json RESULTS.md` turns that into the results table.
  See [RESULTS.md](RESULTS.md).

### Version 2.1: smarter matching

- **Variant check, in all three modes.** After any mode picks a listing, `PCMatcher.variantCheck()` compares size
  (ml / l, g / kg, GB, mAh, W …), pack count, version words ("Pro", "Ultra", "Neo", "Gen 2") and colour with your search.
  A listing that differs is shown as **Different variant** with the reason, and is not counted as the lowest price.
  Small differences, such as a newer "Gen 2" when you did not name a generation, only add a heads-up.
  In Rules mode the matcher now skips a higher-scoring listing that fails the check and takes the next one.
- **Rules first (LLM pick).** Before calling Claude, the no-AI matcher answers any site where it is sure: the best listing
  scores 0.9 or more, passes the brand and variant checks, and no *different* product scores close to it.
  Only the other sites go to Claude, and if every site is clear, Claude is not called at all.
- **Cheapest listing of the same product.** If the same site lists exactly the same product more than once, the
  cheaper listing is shown, with a note naming the first pick. "Exactly the same" is strict: same size, pack, version
  and model numbers, and the titles may differ only in filler words such as "Bluetooth" or "with".

**What this changes on the 8 Dec test** (`node tests/simulate_v21.js` replays the new checks on the 150 hand-judged
site answers, using the listings Claude saw, without spending tokens):

| Change | Effect on the 8 Dec data |
|---|---|
| Variant check | Flags 3 Claude picks: 2 that were judged wrong (AirPods Pro on Meesho, Prestige "Neo" on Myntra) and the Cetaphil *set of 2*, which the old judgment counted as correct but which is not the single bottle searched for |
| Rules first | Rules was sure on 12 of 150 sites and right on all 12; accuracy unchanged (141/150). No product had every site clear, so no whole Claude call was skipped on this deliberately hard set. The usual blocker is a vague search such as "Samsung Galaxy S24 FE" matching both 128 GB and 256 GB |
| Cheapest same listing | 0 swaps. A looser first version would have made 3, and all 3 were wrong (Slim vs Regular fit, denim vs bomber jacket, *Ikigai* vs *Ikigai for Young Readers*), so the rule was made strict |

Both new options are in Settings → *Matching (v2.1)*. The Accuracy test page has a *Rules first* box. Leave it
off when you compare two models, so each model answers every site.

### Version 2.2: your own API key, and a 5-product test

- **Bring your own key.** Anyone can use LLM pick with their own **Anthropic** (Claude Haiku / Sonnet) or **Google Gemini**
  (Gemini 4 Hydrogen by default) API key, set in Settings. `api.js` calls the Anthropic Messages API, or Gemini's
  Interactions API (`POST /v1beta/interactions`, falling back to `streamGenerateContent`), directly from the
  extension with `stream: true`, so the JSON appears token by token in the *Live reply* panel; the same schema check and
  one retry apply. Cost is worked out from the token counts the API returns. Agent mode still runs through Claude Code.
- **5-product test set.** The Accuracy test page now starts with 5 products that the 8 Dec test found on all four sites
  (Sparx sandals, Aurelia kurta, American Tourister backpack, Lavie handbag, Plum face wash). The 50-product set is one
  click away. Models can be mixed, e.g. `haiku, gemini-4-hydrogen` (or the short name `hydrogen`).

**v2.2 real run video:** [docs/price-compare-ai-v2.2-real-run.mp4](docs/price-compare-ai-v2.2-real-run.mp4): screenshots of my own Chrome on 18 Dec: a live streamed LLM pick on Haiku, a validation failure fixed by the retry, the two-model test (live sites, real Claude Haiku and Sonnet) and its results; the numbers are in [RESULTS.md](RESULTS.md).

**v2.2 demo video (simulated):** [docs/price-compare-ai-v2.2-demo-simulated.mp4](docs/price-compare-ai-v2.2-demo-simulated.mp4)
shows the API-key setup, a streamed LLM pick, a failed validation with its retry, the 5-product Haiku-vs-Sonnet test and the
usage page. It runs the real extension, but the AI is the stand-in from `tests/mock_api.py` and the shop pages are samples
(`tests/demo/`), so its numbers are not real results.

Settings → *Reply format (v2)* lets you switch to the CLI's own `--json-schema` mode (the reply is still validated here),
turn streaming off, or spoil the first reply on purpose to watch the retry happen.
Version 2 works with the version 1 helper too, but then the reply appears only when it is complete; run the installer
again to get streaming.

## Demo

[![Watch the v2.2 real run](docs/real-run-poster.jpg)](https://youtu.be/NGAuZxyLoXc)

**Version 2.2, real run (98 s):** [watch on YouTube](https://youtu.be/NGAuZxyLoXc) or [docs/price-compare-ai-v2.2-real-run.mp4](docs/price-compare-ai-v2.2-real-run.mp4). Recorded on
my own Chrome on 18 Dec 2026 with the live Flipkart, Myntra, Meesho and Ajio pages and real Claude answers: a streamed LLM
pick on Claude Haiku, a validation failure fixed by the one retry, the 5-product Haiku vs Sonnet test, and its results
(see [RESULTS.md](RESULTS.md)).

Version 1 (70 s): [docs/price-compare-ai-demo.mp4](docs/price-compare-ai-demo.mp4): the toolbar popup, Rules mode on four
sites, Agent mode with its live token and cost meter, and the Usage & cost page (replays listings recorded on 8 Dec 2026).

## Quick start (Rules mode, no AI)

1. Click **Code → Download ZIP** on this page and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the unzipped folder.
4. Click the extension's toolbar button, pick **Rules**, type a product and press **Compare**.

## Accuracy

Live test on 8 Dec 2026: the same 50 everyday products, every answer checked by hand. Full details are in
[`AI_TEST_REPORT.md`](AI_TEST_REPORT.md); every answer and judgment is in [`test-results/`](test-results).

| Mode | Correct | Checks | AI cost per 1,000 searches |
|---|---|---|---|
| Rules | **93.5%** (187/200) | 4 sites | ~$0 |
| LLM pick (Sonnet) | **94.0%** (141/150) | Flipkart, Myntra, Meesho | $30.49 |
| Agent (Sonnet) | **96.0%** (144/150) | Flipkart, Myntra, Meesho | $41.85 |

The 95% confidence intervals of all three overlap, so this test does not show one mode to be clearly more accurate.
The rules were tuned on these same products, so it is not a held-out test. Ajio was added later and tested with Rules only.

**Meesho brand check.** Meesho listing titles are generic ("Voguish Men Backpacks"); the brand is often named only in the
seller-written product name in the URL, which Meesho does not verify. In the table above such matches were counted as
correct. The extension now shows them as **Brand unverified** and leaves them out of the lowest price. Counting them as not
correct, the results are: Rules 88.0% (176/200), LLM pick 87.3% (131/150), Agent 89.3% (134/150).

In every mode **prices and links come from the page, never from Claude**: Claude only returns a listing id, and the
extension shows that listing's own price.

## Token and cost tracking

- **Live meter** on the compare page: input, output, cache-read and cache-write tokens, total, cost in $ and ₹, turns and time.
  Input and cache tokens update as Claude works; output tokens and the final cost come from the CLI's end-of-run report.
- **Source of the numbers**: the Claude CLI's own `result` event (`usage`, `modelUsage` per model, `total_cost_usd`).
  These are the CLI's estimates from list prices.
- **What the cost means** depends on how the CLI is signed in (shown in Settings):
  with an **API key** it is roughly what you are billed; with a **Claude plan** login the run counts against your plan's
  usage limits and the dollar figure is the API-equivalent value.
- **Usage & cost page**: totals for today, 7 days, this month and all time; averages by mode and model; every search with
  its tokens, cost, turns and time; **Export CSV**; clear history. Stored only in this browser.
- **Limits**: a per-search cap passed to the CLI as `--max-budget-usd` (the run stops when it is reached), a turn cap
  (`--max-turns`), and a daily limit the extension checks before each search. The popup shows the typical cost per
  search for each mode, from your last runs.

## Setup for the AI modes

Not needed for Rules mode. There are two ways to reach the model:

**A. Your own API key (simplest; LLM pick only).** Load the extension (step 3 below), open **Settings → How LLM pick
reaches the AI model**, choose *My Anthropic API key* or *My Google Gemini API key*, paste the key and press **Check key**
(a free call that only lists models). No Python, helper or Claude Code is needed. Replies stream straight from the API.
Get a key at console.anthropic.com (Claude Haiku 5.5: about $0.10 / $0.50 per million input / output tokens) or
aistudio.google.com (Gemini 4 Hydrogen: free tier, or $1.50 / $7.50 per million tokens on the paid tier). The key stays in this
Chrome profile's local storage and is sent only to that provider.

**B. Claude Code on this computer (needed for Agent mode).**

1. **Claude Code**: install it (https://code.claude.com/docs/en/setup) and sign in once by running `claude` in a terminal
   (or set `ANTHROPIC_API_KEY`).
2. **Python 3.8+**: macOS `xcode-select --install` or python.org; Windows python.org (tick “Add python.exe to PATH”); Linux usually has it.
3. **The extension**: unzip, open `chrome://extensions`, turn on *Developer mode*, *Load unpacked*, choose this folder.
   Its ID is always `igcmfadgokmcnledogjhnfmdiipifkkl` (fixed by the key in `manifest.json`).
4. **The local helper** (lets Chrome start the CLI), from this folder's `host` folder:
   - macOS / Linux: `sh host/install.sh`
   - Windows: double-click `host\install.bat`

   It finds `claude` and Python, writes `host/host_config.json`, and registers the helper with Chrome, Chromium, Edge,
   Brave and Vivaldi for the current user only. Options: `--claude /full/path/to/claude`, `--extension-id ID`,
   `--uninstall`. Keep the folder where it is after installing (the registration points to it).
5. Reload the extension and open **Settings**: “Connection to Claude” should say **Connected** and show your CLI
   version and sign-in method.

## Use

- Toolbar button (or `Alt+Shift+L`): type a product, choose Rules, LLM pick or Agent, Compare.
- Select text on any page → right-click → *Compare prices with Claude* or *Compare with the Claude agent*.
- Address bar: type `pca`, a space, then the product.

## How it works

```
compare page ──native messaging──► host/pc_host.py ──spawns──► claude -p --output-format stream-json …
     ▲                                   ▲                                 │ (agent mode)
     │ tool calls / results              │ 127.0.0.1 bridge                ▼
     └────────── tabs + extractor ◄──────┴────────────── host/pc_mcp.py (MCP server the CLI starts)
```

- `pc_host.py` (native messaging host) checks the CLI (`claude --version`, `claude auth status`), runs one
  `claude -p` per search in an empty temporary folder, streams the JSON events to the page, and stops a run on **Stop**
  (SIGINT, so the CLI still reports usage) or when the page closes.
- Every run uses `--tools ""` (no shell, file or web tools), `--permission-mode dontAsk`, `--strict-mcp-config`,
  `--no-session-persistence`, `--disable-slash-commands`, a custom `--system-prompt-file`, and by default
  `--setting-sources project` so your own hooks, plugins and CLAUDE.md files don't load or add tokens.
- LLM pick adds `--json-schema` and reads `structured_output`.
- Agent mode adds `--mcp-config` with `pc_mcp.py` and `--allowedTools mcp__pc`. The tools are `search_site`,
  `open_listing` and `submit_comparison`. The extension runs them in your browser: it opens the site in a background tab,
  reads it with the same extractor as the rule-based extension, and closes it. They only work on the four sites. An agent
  can search each site at most twice and open at most 3 product pages.
- Listing text is passed to Claude as data, and the prompts tell it to ignore instructions inside listings.

## Files

| File | What it does |
|---|---|
| `compare.*` | Search page: all three modes, result cards, live token/cost meter, activity log, Stop |
| `api.js` | v2.2: direct, streamed calls to the Anthropic and Gemini APIs with the user's key (same interface as `claude.js`) |
| `prompts.js` | System prompts, the LLM-mode JSON schema, the retry prompt, agent tool definitions, listing formatting |
| `schema.js` | v2: validates each reply against the JSON Schema and the request; reads site picks from a reply still streaming in |
| `claude.js` | Talks to the native host |
| `shared.js` | Settings, formatting, usage ledger, token totals from CLI results |
| `usage.*` / `options.*` / `popup.*` | Usage & cost, Settings, toolbar popup |
| `extractor.js`, `sites.js`, `core.js` | Reading search pages (shared with the rule-based extension) |
| `pageinfo.js` | Reads a product page for the agent's `open_listing` |
| `host/` | Native host, MCP server, installers |
| `aitest.*` | Accuracy test runner: runs a product list in the AI modes unattended, waits out usage limits, saves results to `test-results/` |
| `setup-windows.bat` | One-click Windows setup: installs or finds Claude Code and Python, registers the helper |
| `tests/mock_api.py`, `tests/host_test.py`, `tests/e2e.js` | Plumbing tests with the real CLI pointed at a stand-in API (no tokens spent) |
| `tests/e2e_api.js` | v2.2: API-key mode in Chrome (Anthropic and Gemini streaming, retry, wrong / missing key, key check) against the stand-in API |
| `tests/variant.test.js`, `tests/simulate_v21.js` | v2.1: variant / same-product tests, and a replay of the new checks on the 8 Dec hand-judged test |
| `tests/schema.test.js`, `tests/host_stream_test.py`, `tests/e2e_v2.js` | v2 tests: the validator, streamed deltas through the helper, and streaming + retry in Chrome |
| `tests/make_results.py` | v2: builds `RESULTS.md` from an Accuracy test export |
| `tests/analyze_results.py` | Summarises a test run: tokens, cost and time, and each product's answers side by side |
| `AI_TEST_REPORT.md`, `test-results/` | The 8 Dec 2026 accuracy test: report, every answer, and the judgments |

## Troubleshooting

- **“The local helper is not installed”**: run the installer, then reload the extension.
- **“installed for a different extension ID”**: run the installer with `--extension-id <the ID on chrome://extensions>`.
- **“Claude CLI not found”**: run the installer with `--claude "$(which claude)"`, or set the path in Settings.
- **“not signed in”**: run `claude` in a terminal and log in. Minimal mode (`--bare`) needs `ANTHROPIC_API_KEY`.
- The helper writes a log to your temp folder: `price-compare-ai-host.log`.
