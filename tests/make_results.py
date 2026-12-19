#!/usr/bin/env python3
"""v2: turn the test runner's export (test-results/ai-test-results.json) into RESULTS.md.

Usage:  python tests/make_results.py RESULTS.md test-results/a.json [test-results/b.json ...]
(or, as before, one export and an optional output name; more than one export are merged)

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


def main(srcs, out):
    datas = [json.load(open(src, encoding="utf-8")) for src in srcs]
    data = datas[0]
    rows, dropped = [], 0
    for d in datas:
        for r in d["results"]:
            if r.get("mode") != "llm":
                continue
            req, ran = str(r.get("requestedModel") or ""), str(r.get("model") or "")
            # A Claude model name asked for while Settings was on Gemini ran on Gemini: that row is not a row for that model.
            if req and not req.lower().startswith("gemini") and ran.lower().startswith("gemini"):
                dropped += 1
                continue
            rows.append(r)
    groups = defaultdict(list)
    for r in rows:
        groups[r.get("requestedModel") or r.get("model") or "?"].append(r)

    lines = []
    meta = data.get("meta", {})
    lines.append(f"# Results: LLM pick on {len(groups)} models (v2)\n")
    for d in datas:
        m = d.get("meta", {})
        lines.append(f"- Test `{m.get('id')}` · {m.get('createdAt', '')[:10]} · {m.get('products')} products · "
                     f"reply format: {(m.get('settings') or {}).get('jsonMode', 'text')} · "
                     f"models: {', '.join(sorted({str(r.get('requestedModel')) for r in d['results'] if r.get('mode') == 'llm'}))}")
    lines.append(f"\n{meta.get('extension', '')}\n")
    if dropped:
        lines.append(f"*{dropped} rows from the 19 Dec run are left out: they asked for `haiku` while Settings was on Gemini, "
                     "so they actually ran on Gemini 4 Hydrogen. Haiku and Sonnet come from the 18 Dec run.*\n")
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
                 "Cost for Haiku and Sonnet is the Claude CLI's own estimate; for Gemini 4 Hydrogen it is worked out from the API's token counts "
                 "at $1.50 in / $7.50 out per million tokens.\n")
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
    a = sys.argv[1:]
    if a and a[0].lower().endswith(".md"):
        main(a[1:], a[0])
    else:
        main(a[:1], a[1] if len(a) > 1 else "RESULTS.md")
