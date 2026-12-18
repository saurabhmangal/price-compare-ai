#!/usr/bin/env python3
"""Reads test-results/ai-test-results.json (written by aitest.html) and prints, per product, what LLM pick, the rule
matcher (same listings) and the agent chose, with the candidate listings that share the product's words, so each answer
can be judged by hand. Also prints token / cost / time statistics.
Usage: python3 analyze_results.py results.json [--product N] [--stats]"""
import json
import re
import statistics
import sys

SITES = ['flipkart', 'myntra', 'meesho', 'ajio']


def words(s):
    return set(re.findall(r'[a-z0-9]+', (s or '').lower()))


def load(path):
    return json.load(open(path, encoding='utf-8'))


def stats(d):
    rows = d['results']
    for mode in ('llm', 'agent'):
        rs = [r for r in rows if r['mode'] == mode]
        if not rs:
            continue
        ok = [r for r in rs if r['status'] == 'ok']
        u = [r['usage'] for r in rs if r.get('usage')]
        cost = [x['costUsd'] or 0 for x in u]
        tok = [x['total'] or 0 for x in u]
        t = [r['durationMs'] / 1000 for r in rs if r.get('durationMs')]
        print(f"{mode}: {len(rs)} searches, {len(ok)} ok, statuses {sorted(set(r['status'] for r in rs))}")
        if u:
            print(f"   tokens total {sum(tok):,}  mean {statistics.mean(tok):,.0f}  median {statistics.median(tok):,.0f}  max {max(tok):,}")
            print(f"   input {sum(x['input'] for x in u):,}  output {sum(x['output'] for x in u):,}  cache read {sum(x['cacheRead'] for x in u):,}  cache write {sum(x['cacheWrite'] for x in u):,}")
            print(f"   cost total ${sum(cost):.4f}  mean ${statistics.mean(cost):.5f}  max ${max(cost):.4f}")
        if t:
            print(f"   time mean {statistics.mean(t):.1f}s  median {statistics.median(t):.1f}s  max {max(t):.1f}s")
        turns = [x['turns'] for x in u if x.get('turns')]
        if turns:
            print(f"   turns mean {statistics.mean(turns):.1f}  max {max(turns)}")
        if mode == 'agent':
            tc = [r.get('toolCalls') or 0 for r in rs]
            print(f"   tool calls mean {statistics.mean(tc):.1f}  max {max(tc)}")
        for r in rs:
            if r['status'] != 'ok':
                print(f"   ! #{r['i'] + 1} {r['q']}: {r['status']} {str(r.get('failure'))[:160]}")
    print('meta', json.dumps(d['meta'].get('totals'))[:400], 'limit waits', d['meta'].get('limitWaits'))


def show(d, idx=None):
    by = {}
    for r in d['results']:
        by.setdefault(r['i'], {})[r['mode']] = r
    for i in sorted(by):
        if idx is not None and i != idx:
            continue
        L, A = by[i].get('llm'), by[i].get('agent')
        q = (L or A)['q']
        qw = words(q)
        print(f"\n=== #{i + 1} {q}")
        for site in SITES:
            parts = []
            if L:
                s = L['sites'].get(site, {})
                parts.append(f"LLM:{s.get('id') or s.get('status')} ₹{s.get('price')} [{s.get('confidence')}] {str(s.get('title'))[:60]} | {str(s.get('reason'))[:90]}"
                             + (f" | caveat: {s['caveat'][:60]}" if s.get('caveat') else ''))
                rl = s.get('rules')
                parts.append('RULES:' + (f"{rl['id']} ₹{rl['price']} {rl['title'][:60]}" if rl else 'not found'))
            if A:
                s = A['sites'].get(site, {})
                parts.append(f"AGENT:{s.get('id') or s.get('status')} ₹{s.get('price')} [{s.get('confidence')}] {str(s.get('title'))[:60]} | {str(s.get('reason'))[:90]}"
                             + (f" | page ₹{s['pagePrice']}" if s.get('pagePrice') else ''))
            print(f"  [{site}] read={(L or A)['sites'].get(site, {}).get('read')}")
            for p in parts:
                print('     ' + p)
            # candidate listings: share the first word (brand) or most query words
            src = (L or A)['listings'].get(site, [])
            brand = next(iter(re.findall(r'[a-z0-9]+', q.lower())), '')
            cands = [x for x in src if brand in words(x[1] + ' ' + x[4]) or len(qw & words(x[1] + ' ' + x[4])) >= max(2, len(qw) - 1)]
            for x in cands[:8]:
                print(f"        {x[0]:>5} ₹{x[2]} {'' if x[3] else 'OOS '}{x[1][:85]}" + (f" | {x[4][:60]}" if site == 'meesho' else ''))
        if A and A.get('queries'):
            print('  agent queries:', '; '.join(f"{x['site']}:{x['query']}" for x in A['queries']))


if __name__ == '__main__':
    data = load(sys.argv[1])
    if '--stats' in sys.argv:
        stats(data)
    else:
        n = None
        if '--product' in sys.argv:
            n = int(sys.argv[sys.argv.index('--product') + 1]) - 1
        show(data, n)
