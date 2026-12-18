# Results: LLM pick on two models (v2)

Real run on 18 Dec 2026 in Chrome on Windows: live Flipkart, Myntra, Meesho and Ajio pages, Claude Haiku 5.5 and Claude Sonnet 5.5 through Claude Code (signed in with a Claude plan, so the dollar figures are API-equivalent estimates). Rules first was off, so every site went to the model.

Test `tmxt725am` · 2026-12-18 · Price Compare AI – Claude for Flipkart · Myntra · Meesho · Ajio 2.2.0 · 5 products · reply format: text

| Model | Success | Valid JSON, first try | Valid JSON, after retry | Retries | Mean latency | Claude time | First words | Cost / search | Cost / 1,000 | Picks | Agrees with Rules |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Claude Haiku 5.5 | 100.0% (5/5) | 100.0% (5/5) | 100.0% (5/5) | 0 | 25.9 s | 11.4 s | 8.7 s | $0.00211 | $2.11 | 100.0% (20/20) | 15.0% (3/20) |
| Claude Sonnet 5.5 | 100.0% (5/5) | 100.0% (5/5) | 100.0% (5/5) | 0 | 24.6 s | 10.6 s | 7.0 s | $0.03330 | $33.30 | 100.0% (20/20) | 20.0% (4/20) |

**How to read it.** *Success* = the search finished and the final reply passed every check. *Valid JSON* counts replies that parsed and passed the schema plus the request checks (only requested sites, no repeated sites, listing ids that exist and belong to that site). When the first reply failed, the extension retried once with the validator's error messages in the prompt. *Mean latency* is the whole search, including opening and reading the four shopping sites; *Claude time* is only the model calls; *First words* is when the streamed reply started to appear. Cost is the Claude CLI's own estimate.


## What stands out

- **Both models: 10 of 10 searches succeeded and every reply was valid JSON on the first try.** The one-retry path was not needed
  in this run (it is exercised in `tests/e2e_v2.js` and shown in the demo video with a deliberately spoiled reply).
- **Haiku costs about 16× less than Sonnet** ($2.11 vs $33.30 per 1,000 searches) **at the same speed** (about 25 s per
  search, most of it reading four shopping sites; the model itself took about 11 s, and the first streamed words came after
  7 to 9 s).
- **They mostly agree:** the two models chose the same listing on 16 of 20 site answers.
- **Meesho needs care:** for 3 of the 5 products (Sparx, Aurelia, American Tourister) the Meesho listing named no brand in its
  title (for example just "Kurtis"); both models picked one anyway but marked it low confidence, and the extension shows it as
  *Brand unverified* and leaves it out of the lowest price.
- *Agrees with Rules* is low because these are broad searches (brand + category): many listings fit, and the no-AI matcher
  and the model often choose different but equally valid ones.

The raw data is `test-results/ai-test-results-2026-12-18.json`. Regenerate this table with
`python tests/make_results.py test-results/ai-test-results-2026-12-18.json RESULTS.md`.
