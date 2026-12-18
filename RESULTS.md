# Results: LLM pick on two models (v2)

The two-model run (Claude Haiku 5.5 and Claude Sonnet 5.5 on the 50-product baseline set) has not been run with version 2 yet.
When it has, this file is replaced by the output of:

```
python tests/make_results.py test-results/ai-test-results.json RESULTS.md
```

Columns: success, valid JSON on the first try, valid JSON after the one retry, retries, mean latency, Claude time,
time to the first streamed words, cost per search and per 1,000 searches, picks, and agreement with the no-AI Rules matcher.

For comparison, version 1's accuracy test (8 Dec 2026, `AI_TEST_REPORT.md`) used Haiku 5.5 for LLM pick:
about $0.0015 per search and 12.7 s mean per search.
