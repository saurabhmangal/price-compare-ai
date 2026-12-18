#!/usr/bin/env python3
"""Drives pc_host.py the way the extension does (native messaging framing) against the real Claude CLI,
which is pointed at mock_api.py. Checks hello, an LLM-mode run and an agent-mode run with tool calls."""
import json, os, struct, subprocess, sys, tempfile, time, threading

HERE = os.path.dirname(os.path.abspath(__file__))
HOST = os.path.join(HERE, '..', 'host', 'pc_host.py')
PORT = int(os.environ.get('MOCK_PORT', '8765'))

cfg = {"env": {"ANTHROPIC_BASE_URL": "http://127.0.0.1:%d" % PORT, "ANTHROPIC_API_KEY": "sk-ant-test-not-real",
               "DISABLE_TELEMETRY": "1", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1"}}
cfg_file = os.path.join(tempfile.gettempdir(), 'pcai_test_config.json')
json.dump(cfg, open(cfg_file, 'w'))
env = dict(os.environ, PC_HOST_CONFIG=cfg_file)
p = subprocess.Popen([sys.executable, HOST], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env)

def send(m):
    d = json.dumps(m).encode()
    p.stdin.write(struct.pack('<I', len(d)) + d); p.stdin.flush()

def recv():
    h = p.stdout.read(4)
    if len(h) < 4: return None
    return json.loads(p.stdout.read(struct.unpack('<I', h)[0]))

LISTINGS = {
  'flipkart': [{"id": "fk1", "title": "Back Cover for boAt Airdopes 141", "price": 149},
               {"id": "fk2", "title": "boAt Airdopes 141 Bluetooth Headset", "brand": "boAt", "price": 1099, "in_stock": True}],
  'myntra': [{"id": "my1", "title": "boAt Airdopes 141 Gen 2 TWS Earbuds", "price": 849}],
  'meesho': [{"id": "ms1", "title": "Earbuds Case Cover", "price": 149}],
  'ajio': [{"id": "aj1", "title": "boAt Airdopes 141 TWS Earbuds", "brand": "boAt", "price": 999}],
}

send({"type": "hello"})
h = recv(); print('HELLO', json.dumps(h)[:400])

# ---- LLM mode
prompt = "Product searched: boAt Airdopes 141\nSites to check: Flipkart, Myntra, Meesho, Ajio\n\n" + "\n".join(
    "%s:\n" % s.title() + "\n".join("[%s] %s | ₹%s" % (l['id'], l['title'], l['price']) for l in ls) for s, ls in LISTINGS.items())
schema = {"type": "object", "properties": {"sites": {"type": "array", "items": {"type": "object", "properties": {
    "site": {"type": "string"}, "match_id": {"type": ["string", "null"]}, "confidence": {"type": "string"},
    "reason": {"type": "string"}, "caveat": {"type": "string"}}, "required": ["site", "match_id"]}},
    "summary": {"type": "string"}}, "required": ["sites"]}
t0 = time.time()
send({"type": "run", "runId": "llm1", "mode": "llm", "model": "haiku", "prompt": prompt,
      "systemPrompt": "Pick matching listings.", "jsonSchema": schema, "maxTurns": 4, "maxBudgetUsd": 0.2})
while True:
    m = recv()
    if m is None: print('host closed'); break
    if m['type'] == 'event':
        e = m['event']; print('  EV', e['kind'], e.get('subtype') or '', json.dumps(e.get('blocks') or e.get('tools') or '')[:160])
    else:
        print(' ', m['type'], json.dumps(m)[:300])
    if m['type'] == 'done':
        r = m['result'] or {}
        print('LLM DONE %.1fs' % (time.time() - t0), 'exit', m['exitCode'], 'subtype', r.get('subtype'), 'cost', r.get('total_cost_usd'))
        print('  usage', r.get('usage')); print('  modelUsage', json.dumps(r.get('modelUsage'))[:300])
        print('  structured', json.dumps(r.get('structured_output'))[:400])
        if m.get('stderr'): print('  stderr', m['stderr'][-600:])
        break

# ---- agent mode
tools = [
  {"name": "search_site", "description": "Search a marketplace", "inputSchema": {"type": "object", "properties": {
      "site": {"type": "string", "enum": ["flipkart", "myntra", "meesho", "ajio"]}, "query": {"type": "string"}}, "required": ["site", "query"]},
   "annotations": {"readOnlyHint": True, "openWorldHint": True}},
  {"name": "open_listing", "description": "Open a listing page", "inputSchema": {"type": "object", "properties": {
      "listing_id": {"type": "string"}}, "required": ["listing_id"]}},
  {"name": "submit_comparison", "description": "Final answer", "inputSchema": {"type": "object", "properties": {
      "results": {"type": "array", "items": {"type": "object"}}, "summary": {"type": "string"}}, "required": ["results"]}},
]
t0 = time.time()
send({"type": "run", "runId": "ag1", "mode": "agent", "model": "sonnet", "tools": tools,
      "prompt": "Product: boAt Airdopes 141\nSites to check: Flipkart, Myntra, Meesho, Ajio",
      "systemPrompt": "You are a shopping agent.", "maxTurns": 10, "maxBudgetUsd": 0.5})
calls = []
while True:
    m = recv()
    if m is None: print('host closed'); break
    if m['type'] == 'tool_call':
        calls.append((m['name'], m['args']))
        print('  TOOL %.2f' % (time.time() - t0), m['name'], m['args'])
        if m['name'] == 'search_site':
            content = json.dumps({"site": m['args']['site'], "status": "ok", "listings": LISTINGS[m['args']['site']]})
        elif m['name'] == 'open_listing':
            content = json.dumps({"listing_id": m['args']['listing_id'], "title": "boAt Airdopes 141", "price": 1099, "in_stock": True})
        else:
            content = "Recorded."
        def later(cid=m['callId'], c=content, d=1.0 if m['name'] == 'search_site' else 0):
            time.sleep(d); send({"type": "tool_result", "callId": cid, "ok": True, "content": c})
        threading.Thread(target=later).start()
    elif m['type'] == 'event':
        e = m['event']; print('  EV', e['kind'], e.get('subtype') or '', json.dumps(e.get('blocks') or e.get('items') or e.get('mcp_servers') or '')[:200])
    else:
        print(' ', m['type'], json.dumps(m)[:200])
    if m['type'] == 'done':
        r = m['result'] or {}
        print('AGENT DONE %.1fs' % (time.time() - t0), 'exit', m['exitCode'], 'subtype', r.get('subtype'), 'turns', r.get('num_turns'), 'cost', r.get('total_cost_usd'))
        print('  usage', r.get('usage'))
        if m.get('stderr'): print('  stderr', m['stderr'][-600:])
        break
print('TOOL CALLS', [c[0] for c in calls])
p.stdin.close(); p.wait(10)
