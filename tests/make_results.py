#!/usr/bin/env python3
"""v2: turn the test runner's export (test-results/ai-test-results.json) into RESULTS.md.

Usage:  python tests/make_results.py test-results/ai-test-results.json [RESULTS.md]

Per model it reports:
  success        - the run finished and the final reply passed validation (schema + request checks)
  valid JSON     - share of replies that passed validation on the first try, and after the one retry
  retries        - runs where the first reply failed validation and the retry was used
  latency        - mean wall time per search (reading the sites + Claude), mean Claude time, time to first streamed words
  cost           - mean CLI-reported cost per search, and per 1,000 searches
  picks          - sites where the model picked a listing, out of sites that had listings
  agrees w/ Rules - of those sites, how often the model picked the same listing as the no-AI Rules matcher
"""
import json
import statistics as st
import sys
from collections import defaultdict


def mean(xs):
    xs = [x for x in xs if x is not None]
    return st.mean(xs) if xs else None


def secs(ms):
    return "—" if ms is None else f"{ms / 1000:.1f} s"


def pct(a, b):
    return "—" if not b else f"{100 * a / b:.1f}% ({a}/{b})"


def main(src, out):
    data = json.load(open(src, encoding="utf-8"))
    rows = [r for r in data["results"] if r.get("mode") == "llm"]
    groups = defaultdict(list)
    for r in rows:
        groups[r.get("requestedModel") or r.get("model") or "?"].append(r)

    lines = []
    meta = data.get("meta", {})
    lines.append("# Results: LLM pick on two models (v2)\n")
    lines.append(f"Test `{meta.get('id')}` · {meta.get('createdAt', '')[:10]} · {meta.get('extension', '')} · "
                 f"{meta.get('products')} products · reply format: "
                 f"{(meta.get('settings') or {}).get('jsonMode', 'text')}\n")
    lines.append("| Model | Success | Valid JSON, first try | Valid JSON, after retry | Retries | Mean latency | Claude time | First words | Cost / search | Cost / 1,000 | Picks | Agrees with Rules |")
    lines.append("|---|---|---|---|---|---|---|---|---|---|---|---|")
    for model, rs in sorted(groups.items()):
        n = len(rs)
        checked = [r for r in rs if r.get("validation")]
        v1 = sum(1 for r in checked if r["validation"][0]["ok"])
        vf = sum(1 for r in checked if r["validation"][-1]["ok"])
        retried = sum(1 for r in checked if len(r["validation"]) > 1)
        ok = sum(1 for r in rs if r.get("status") == "ok" and r.get("validation") and r["validation"][-1]["ok"])
        cost = mean([(r.get("usage") or {}).get("costUsd") for r in rs])
        lat = mean([r.get("durationMs") for r in rs])
        api = mean([sum(v.get("ms") or 0 for v in r["validation"]) for r in checked])
        ttft = mean([r["validation"][0].get("ttftMs") for r in checked])
        had, picked, agree = 0, 0, 0
        for r in rs:
            for s in (r.get("sites") or {}).values():
                if not s.get("onPage"):
                    continue
                had += 1
                if s.get("status") == "found":
                    picked += 1
                    if s.get("rules") and s["rules"].get("id") == s.get("id"):
                        agree += 1
        lines.append(f"| {model} | {pct(ok, n)} | {pct(v1, len(checked))} | {pct(vf, len(checked))} | {retried} | "
                     f"{secs(lat)} | {secs(api)} | {secs(ttft)} | "
                     f"{'—' if cost is None else f'${cost:.5f}'} | {'—' if cost is None else f'${cost * 1000:.2f}'} | "
                     f"{pct(picked, had)} | {pct(agree, picked)} |")

    lines.append("\n**How to read it.** *Success* = the search finished and the final reply passed every check. "
                 "*Valid JSON* counts replies that parsed and passed the schema plus the request checks "
                 "(only requested sites, no repeated sites, listing ids that exist and belong to that site). "
                 "When the first reply failed, the extension retried once with the validator's error messages in the prompt. "
                 "*Mean latency* is the whole search, including opening and reading the four shopping sites; "
                 "*Claude time* is only the model calls; *First words* is when the streamed reply started to appear. "
                 "Cost is the Claude CLI's own estimate.\n")
    fails = [(m, r) for m, rs in groups.items() for r in rs if r.get("validation") and not r["validation"][0]["ok"]]
    if fails:
        lines.append("## Validation failures\n")
        lines.append("| Model | Product | First reply errors | Retry |")
        lines.append("|---|---|---|---|")
        for m, r in fails:
            errs = "; ".join(r["validation"][0]["errors"][:3]).replace("|", "\\|")
            lines.append(f"| {m} | {r['q']} | {errs} | {'valid' if r['validation'][-1]['ok'] else 'still invalid'} |")
    open(out, "w", encoding="utf-8").write("\n".join(lines) + "\n")
    print("wrote", out)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else "RESULTS.md")
