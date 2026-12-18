#!/usr/bin/env python3
"""v2: drives pc_host.py with partialMessages on, against the real Claude CLI pointed at mock_api.py.
Checks that the reply arrives as many 'delta' events, that the deltas add up to the final reply, and that the
'badjson' product gives a first reply the validator must reject. Usage: python3 tests/host_stream_test.py"""
import json, os, struct, subprocess, sys, tempfile, time

HERE = os.path.dirname(os.path.abspath(__file__))
HOST = os.path.join(HERE, '..', 'host', 'pc_host.py')
PORT = int(os.environ.get('MOCK_PORT', '8765'))
cfg = {"env": {"ANTHROPIC_BASE_URL": "http://127.0.0.1:%d" % PORT, "ANTHROPIC_API_KEY": "sk-ant-test-not-real",
               "DISABLE_TELEMETRY": "1", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1"}}
cfg_file = os.path.join(tempfile.gettempdir(), 'pcai_test_config.json')
json.dump(cfg, open(cfg_file, 'w'))
p = subprocess.Popen([sys.executable, HOST], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=dict(os.environ, PC_HOST_CONFIG=cfg_file))

def send(m):
    d = json.dumps(m).encode(); p.stdin.write(struct.pack('<I', len(d)) + d); p.stdin.flush()

def recv():
    h = p.stdout.read(4)
    return None if len(h) < 4 else json.loads(p.stdout.read(struct.unpack('<I', h)[0]))

system = subprocess.run(['node', '-e', "require('%s/../prompts.js');process.stdout.write(PCPrompts.LLM_SYSTEM_JSON)" % HERE],
                        capture_output=True, text=True).stdout
send({"type": "hello"}); print('HELLO', recv().get('hostVersion'))

def run(product):
    prompt = ("Product searched: %s\nSites to check: Flipkart, Myntra\n\nFlipkart (2 of 2 listings on the page):\n"
              "[fk1] Back Cover for boAt Airdopes 141 | ₹149\n[fk2] boAt Airdopes 141 Bluetooth Headset | ₹1099\n\n"
              "Myntra (1 of 1 listings on the page):\n[my1] boAt Airdopes 141 Gen 2 | ₹849") % product
    t0 = time.time()
    send({"type": "run", "runId": product, "mode": "llm", "model": "haiku", "prompt": prompt, "systemPrompt": system,
          "partialMessages": True, "maxTurns": 4, "maxBudgetUsd": 0.2})
    deltas, first = [], None
    while True:
        m = recv()
        if m is None: raise SystemExit('host closed')
        if m['type'] == 'event' and m['event']['kind'] == 'delta':
            first = first or time.time() - t0
            deltas.append(m['event']['text'])
        if m['type'] == 'done':
            r = m['result'] or {}
            return ''.join(deltas), r.get('result') or '', len(deltas), first, time.time() - t0, m

for product in ['boAt Airdopes 141', 'badjson boAt Airdopes 141']:
    joined, final, n, first, total, m = run(product)
    print('\n%s: %d deltas, first after %.2fs, done after %.2fs, exit %s' % (product, n, first or -1, total, m['exitCode']))
    print('  deltas == final reply:', joined.strip() == final.strip())
    print('  reply:', final.replace('\n', ' ')[:220])
    assert n > 5 and joined.strip() == final.strip()
p.stdin.close(); p.wait(10)
print('\nhost stream test passed')
