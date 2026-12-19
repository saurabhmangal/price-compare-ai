# Results: LLM pick on 3 models (v2)

- Test `tmxt725am` · 2026-12-18 · 5 products · reply format: text · models: haiku, sonnet
- Test `tmxtqhkrq` · 2026-12-19 · 5 products · reply format: text · models: gemini-4-hydrogen, haiku

Price Compare AI – Claude for Flipkart · Myntra · Meesho · Ajio 2.2.0

*5 rows from the 19 Dec run are left out: they asked for `haiku` while Settings was on Gemini, so they actually ran on Gemini 4 Hydrogen. Haiku and Sonnet come from the 18 Dec run.*

| Model | Success | Valid JSON, first try | Valid JSON, after retry | Retries | Mean latency | Claude time | First words | Cost / search | Cost / 1,000 | Picks | Agrees with Rules |
|---|---|---|---|---|---|---|---|---|---|---|---|
| gemini-4-hydrogen | 100.0% (5/5) | 100.0% (5/5) | 100.0% (5/5) | 0 | 30.3 s | 15.6 s | 13.1 s | $0.02541 | $25.41 | 100.0% (20/20) | 20.0% (4/20) |
| haiku | 100.0% (5/5) | 100.0% (5/5) | 100.0% (5/5) | 0 | 25.9 s | 11.4 s | 8.7 s | $0.00211 | $2.11 | 100.0% (20/20) | 15.0% (3/20) |
| sonnet | 100.0% (5/5) | 100.0% (5/5) | 100.0% (5/5) | 0 | 24.6 s | 10.6 s | 7.0 s | $0.03330 | $33.30 | 100.0% (20/20) | 20.0% (4/20) |

**How to read it.** *Success* = the search finished and the final reply passed every check. *Valid JSON* counts replies that parsed and passed the schema plus the request checks (only requested sites, no repeated sites, listing ids that exist and belong to that site). When the first reply failed, the extension retried once with the validator's error messages in the prompt. *Mean latency* is the whole search, including opening and reading the four shopping sites; *Claude time* is only the model calls; *First words* is when the streamed reply started to appear. Cost for Haiku and Sonnet is the Claude CLI's own estimate; for Gemini 4 Hydrogen it is worked out from the API's token counts at $1.50 in / $7.50 out per million tokens.

