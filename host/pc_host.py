#!/usr/bin/env python3
"""Native messaging host for the "Price Compare AI" Chrome extension.

Chrome starts this program when the extension connects to "com.pricecompare.claude". It:
  * reports which Claude CLI is installed and how it is signed in ("hello");
  * runs `claude -p` for each request ("run") and streams its JSON events back to the extension;
  * in agent mode, starts a local bridge so the MCP server (pc_mcp.py), which the CLI launches, can pass
    tool calls to the extension and get the extension's answers back;
  * stops a run on request ("cancel") or when Chrome closes the connection.

Messages use Chrome's native messaging framing: a 4-byte little-endian length, then UTF-8 JSON.
Python 3.8+ standard library only.
"""
import json
import os
import platform
import secrets
import shutil
import signal
import socket
import socketserver
import struct
import subprocess
import sys
import tempfile
import threading
import time
import uuid

HOST_VERSION = "2.0.0"
HERE = os.path.dirname(os.path.abspath(__file__))
CONFIG_FILE = os.environ.get("PC_HOST_CONFIG") or os.path.join(HERE, "host_config.json")
LOG_FILE = os.path.join(tempfile.gettempdir(), "price-compare-ai-host.log")
IS_WIN = os.name == "nt"
MAX_EVENT_TEXT = 4000          # characters of assistant text / tool input forwarded per block
MAX_TOOL_PREVIEW = 400         # characters of each tool result forwarded for the activity log
TOOL_WAIT = 160                # seconds the bridge waits for the extension to answer a tool call
RESULTS_DIR = os.path.join(os.path.dirname(HERE), "test-results")   # accuracy-test output, next to the extension

_write_lock = threading.Lock()


# ----------------------------------------------------------------------------- framing
def _stdio_binary():
    if IS_WIN:
        import msvcrt  # noqa: PLC0415
        msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY)
        msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)


def read_msg():
    raw = sys.stdin.buffer.read(4)
    if len(raw) < 4:
        return None
    (n,) = struct.unpack("<I", raw)
    data = sys.stdin.buffer.read(n)
    if len(data) < n:
        return None
    return json.loads(data.decode("utf-8"))


def send(msg):
    data = json.dumps(msg, ensure_ascii=False).encode("utf-8")
    if len(data) > 1000000:  # Chrome rejects host messages over 1 MB
        msg = {"type": "error", "runId": msg.get("runId"), "message": "A message from the helper was too large and was dropped."}
        data = json.dumps(msg).encode("utf-8")
    with _write_lock:
        sys.stdout.buffer.write(struct.pack("<I", len(data)))
        sys.stdout.buffer.write(data)
        sys.stdout.buffer.flush()


def log(*a):
    try:
        with open(LOG_FILE, "a", encoding="utf-8") as f:
            f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + " ".join(str(x) for x in a) + "\n")
    except OSError:
        pass


# ----------------------------------------------------------------------------- config / discovery
def load_config():
    try:
        with open(CONFIG_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def extra_path_dirs():
    home = os.path.expanduser("~")
    dirs = [os.path.join(home, ".local", "bin"), os.path.join(home, ".claude", "local"),
            os.path.join(home, ".npm-global", "bin"), os.path.join(home, ".bun", "bin"),
            "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
    if IS_WIN:
        appdata = os.environ.get("APPDATA", "")
        localapp = os.environ.get("LOCALAPPDATA", "")
        dirs = [os.path.join(home, ".local", "bin"), os.path.join(appdata, "npm"),
                os.path.join(localapp, "Programs", "claude"), os.path.join(home, ".claude", "local")]
    return [d for d in dirs if d and os.path.isdir(d)]


def child_env(cfg, claude_path):
    env = dict(os.environ)
    dirs = [os.path.dirname(claude_path)] if claude_path else []
    dirs += extra_path_dirs()
    env["PATH"] = os.pathsep.join(dirs + [env.get("PATH", "")])
    env.setdefault("MCP_TIMEOUT", "30000")
    for k, v in (cfg.get("env") or {}).items():   # optional extra variables from host_config.json
        env[str(k)] = str(v)
    return env


def find_claude(override=None):
    cfg = load_config()
    for cand in (override, cfg.get("claude_path")):
        if cand and os.path.isfile(cand):
            return cand
    path = os.pathsep.join(extra_path_dirs() + [os.environ.get("PATH", "")])
    for name in (["claude.exe", "claude.cmd", "claude"] if IS_WIN else ["claude"]):
        hit = shutil.which(name, path=path)
        if hit:
            return hit
    return None


def popen_kwargs():
    if IS_WIN:
        return {"creationflags": 0x00000200 | 0x08000000}  # CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW
    return {"start_new_session": True}


def run_quick(argv, env, timeout=25):
    try:
        p = subprocess.run(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                           env=env, timeout=timeout, **popen_kwargs())
        return p.returncode, p.stdout.decode("utf-8", "replace").strip(), p.stderr.decode("utf-8", "replace").strip()
    except Exception as e:  # noqa: BLE001
        return -1, "", str(e)


def hello(msg):
    cfg = load_config()
    claude = find_claude(msg.get("claudePath"))
    info = {"type": "hello", "hostVersion": HOST_VERSION, "python": platform.python_version(),
            "platform": platform.system(), "claudePath": claude, "claudeVersion": None, "auth": None, "error": None}
    if not claude:
        info["error"] = "Claude CLI not found. Install Claude Code, then run the helper installer again (or set its path in Settings)."
        send(info)
        return
    env = child_env(cfg, claude)
    code, out, err = run_quick([claude, "--version"], env)
    if code != 0:
        info["error"] = "Could not run the Claude CLI: " + (err or out or "exit %s" % code)[:400]
        send(info)
        return
    info["claudeVersion"] = out.splitlines()[0] if out else ""
    flag = os.path.join(HERE, "autostart-test.flag")      # left by setup-windows.bat: open the accuracy test once
    if os.path.exists(flag):
        info["autostartTest"] = True
        try:
            os.remove(flag)
        except OSError:
            pass
    code, out, err = run_quick([claude, "auth", "status", "--json"], env)
    if code == 0 or out.startswith("{"):
        try:
            info["auth"] = json.loads(out)
        except ValueError:
            info["auth"] = {"raw": out[:300]}
    send(info)


# ----------------------------------------------------------------------------- bridge for agent tools
class Bridge:
    """127.0.0.1 TCP server: pc_mcp.py sends one JSON line per tool call, gets one JSON line back."""

    def __init__(self):
        self.token = secrets.token_hex(16)
        self.pending = {}
        self.lock = threading.Lock()
        bridge = self

        class Handler(socketserver.StreamRequestHandler):
            def handle(self):
                try:
                    line = self.rfile.readline(2000000)
                    req = json.loads(line.decode("utf-8"))
                    if not secrets.compare_digest(str(req.get("token", "")), bridge.token):
                        self.wfile.write(b'{"ok": false, "content": "bad token"}\n')
                        return
                    res = bridge.forward(req.get("name", ""), req.get("args") or {})
                except Exception as e:  # noqa: BLE001
                    res = {"ok": False, "content": "Bridge error: %s" % e}
                self.wfile.write((json.dumps(res, ensure_ascii=False) + "\n").encode("utf-8"))

        class Server(socketserver.ThreadingTCPServer):
            daemon_threads = True
            allow_reuse_address = True

        self.server = Server(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.run_id = None

    def forward(self, name, args):
        call_id = uuid.uuid4().hex[:12]
        ev = threading.Event()
        with self.lock:
            self.pending[call_id] = {"event": ev, "result": None}
        send({"type": "tool_call", "runId": self.run_id, "callId": call_id, "name": name, "args": args})
        ok = ev.wait(TOOL_WAIT)
        with self.lock:
            entry = self.pending.pop(call_id, None)
        if not ok or not entry or entry["result"] is None:
            return {"ok": False, "content": "The browser did not answer in time."}
        return entry["result"]

    def resolve(self, call_id, ok, content):
        with self.lock:
            entry = self.pending.get(call_id)
            if entry:
                entry["result"] = {"ok": bool(ok), "content": content}
                entry["event"].set()

    def fail_all(self, why):
        with self.lock:
            for entry in self.pending.values():
                entry["result"] = {"ok": False, "content": why}
                entry["event"].set()


_bridge = None


def bridge():
    global _bridge
    if _bridge is None:
        _bridge = Bridge()
    return _bridge


# ----------------------------------------------------------------------------- one CLI run
def clip(s, n):
    s = s if isinstance(s, str) else json.dumps(s, ensure_ascii=False)
    return s if len(s) <= n else s[:n] + "…"


def compact_event(ev):
    """Shrink a stream-json event to what the extension shows (activity log, live token meter, result)."""
    t = ev.get("type")
    if t == "stream_event":   # v2: --include-partial-messages; forward only the new text of the reply
        e = ev.get("event") or {}
        d = e.get("delta") or {}
        if e.get("type") == "content_block_delta" and not ev.get("parent_tool_use_id"):
            if d.get("type") == "text_delta" and d.get("text"):
                return {"kind": "delta", "text": d["text"]}
            if d.get("type") == "input_json_delta" and d.get("partial_json"):
                return {"kind": "delta", "text": d["partial_json"], "json": True}
        return None
    if t == "system":
        out = {"kind": "system", "subtype": ev.get("subtype")}
        if ev.get("subtype") == "init":
            for k in ("model", "permissionMode", "apiKeySource", "claude_code_version", "session_id"):
                out[k] = ev.get(k)
            out["tools"] = ev.get("tools", [])
            out["mcp_servers"] = ev.get("mcp_servers", [])
            if ev.get("mcp_server_errors"):
                out["mcp_server_errors"] = ev["mcp_server_errors"]
        elif ev.get("subtype") == "api_retry":
            for k in ("attempt", "max_retries", "retry_delay_ms", "error_status", "error"):
                out[k] = ev.get(k)
        elif ev.get("subtype") == "permission_denied":
            out["detail"] = clip(ev, 400)
        return out
    if t == "assistant":
        m = ev.get("message") or {}
        blocks = []
        for b in m.get("content") or []:
            bt = b.get("type")
            if bt == "text":
                blocks.append({"type": "text", "text": clip(b.get("text", ""), MAX_EVENT_TEXT)})
            elif bt == "tool_use":
                blocks.append({"type": "tool_use", "id": b.get("id"), "name": b.get("name"),
                               "input": b.get("input") if len(json.dumps(b.get("input"))) < MAX_EVENT_TEXT
                               else clip(b.get("input"), MAX_EVENT_TEXT)})
            elif bt == "thinking":
                blocks.append({"type": "thinking"})
        return {"kind": "assistant", "id": m.get("id"), "model": m.get("model"), "usage": m.get("usage"),
                "blocks": blocks, "parent": ev.get("parent_tool_use_id")}
    if t == "user":
        items = []
        content = (ev.get("message") or {}).get("content")
        if isinstance(content, list):
            for b in content:
                if b.get("type") == "tool_result":
                    c = b.get("content")
                    if isinstance(c, list):
                        c = " ".join(x.get("text", "") for x in c if isinstance(x, dict))
                    items.append({"tool_use_id": b.get("tool_use_id"), "is_error": bool(b.get("is_error")),
                                  "preview": clip(c or "", MAX_TOOL_PREVIEW)})
        return {"kind": "tool_results", "items": items} if items else None
    if t == "result":
        out = dict(ev)
        if isinstance(out.get("result"), str):
            out["result"] = clip(out["result"], 20000)
        out["kind"] = "result"
        return out
    return None  # active_goal, autocompact_state, stream_event … are not needed


class Run:
    def __init__(self, msg):
        self.msg = msg
        self.id = msg.get("runId") or uuid.uuid4().hex[:8]
        self.proc = None
        self.result = None
        self.stderr_tail = ""
        self.workdir = tempfile.mkdtemp(prefix="pcai-run-")
        self.cancelled = False

    def argv(self, claude):
        m = self.msg
        mode = m.get("mode", "llm")
        sp = os.path.join(self.workdir, "system_prompt.txt")
        with open(sp, "w", encoding="utf-8") as f:
            f.write(m.get("systemPrompt") or "")
        a = [claude, "-p", "--output-format", "stream-json", "--verbose",
             "--model", m.get("model") or "sonnet",
             "--system-prompt-file", sp,
             "--tools", "",                       # no built-in tools: no shell, no files, no web
             "--no-session-persistence", "--disable-slash-commands", "--no-chrome",
             "--strict-mcp-config", "--permission-mode", "dontAsk"]
        if m.get("isolate", True):
            a += ["--setting-sources", "project"]   # empty run folder: skips your hooks, plugins and CLAUDE.md
        if m.get("bare"):
            a.append("--bare")
        if m.get("maxTurns"):
            a += ["--max-turns", str(int(m["maxTurns"]))]
        if m.get("maxBudgetUsd"):
            a += ["--max-budget-usd", "%.4f" % float(m["maxBudgetUsd"])]
        if m.get("fallbackModel"):
            a += ["--fallback-model", m["fallbackModel"]]
        if m.get("partialMessages"):
            a += ["--include-partial-messages"]
        if m.get("jsonSchema"):
            a += ["--json-schema", json.dumps(m["jsonSchema"], separators=(",", ":"))]
        if mode == "agent" and m.get("tools"):
            b = bridge()
            b.run_id = self.id
            tools_file = os.path.join(self.workdir, "tools.json")
            with open(tools_file, "w", encoding="utf-8") as f:
                json.dump(m["tools"], f)
            cfg = load_config()
            py = cfg.get("python_path") or sys.executable
            mcp = {"mcpServers": {"pc": {"type": "stdio", "command": py,
                                         "args": [os.path.join(HERE, "pc_mcp.py")],
                                         "env": {"PC_BRIDGE_PORT": str(b.port), "PC_BRIDGE_TOKEN": b.token,
                                                 "PC_TOOLS_FILE": tools_file}}}}
            mcp_file = os.path.join(self.workdir, "mcp.json")
            with open(mcp_file, "w", encoding="utf-8") as f:
                json.dump(mcp, f)
            a += ["--mcp-config", mcp_file, "--allowedTools", "mcp__pc"]
        return a

    def start(self):
        cfg = load_config()
        claude = find_claude(self.msg.get("claudePath"))
        if not claude:
            send({"type": "done", "runId": self.id, "exitCode": None, "result": None,
                  "error": "Claude CLI not found. Install Claude Code and run the helper installer again."})
            return
        argv = self.argv(claude)
        log("run", self.id, " ".join(x if len(x) < 80 else x[:77] + "..." for x in argv))
        try:
            self.proc = subprocess.Popen(argv, cwd=self.workdir, env=child_env(cfg, claude), stdin=subprocess.PIPE,
                                         stdout=subprocess.PIPE, stderr=subprocess.PIPE, **popen_kwargs())
        except Exception as e:  # noqa: BLE001
            send({"type": "done", "runId": self.id, "exitCode": None, "result": None, "error": "Could not start Claude: %s" % e})
            return
        send({"type": "started", "runId": self.id, "pid": self.proc.pid, "model": self.msg.get("model")})
        threading.Thread(target=self._feed_stdin, daemon=True).start()
        threading.Thread(target=self._read_stderr, daemon=True).start()
        threading.Thread(target=self._read_stdout, daemon=True).start()

    def _feed_stdin(self):
        try:
            self.proc.stdin.write((self.msg.get("prompt") or "").encode("utf-8"))
            self.proc.stdin.close()
        except OSError:
            pass

    def _read_stderr(self):
        for raw in self.proc.stderr:
            self.stderr_tail = (self.stderr_tail + raw.decode("utf-8", "replace"))[-4000:]

    def _read_stdout(self):
        for raw in self.proc.stdout:
            line = raw.decode("utf-8", "replace").strip()
            if not line.startswith("{"):
                continue
            try:
                ev = json.loads(line)
            except ValueError:
                continue
            small = compact_event(ev)
            if small is None:
                continue
            if small["kind"] == "result":
                self.result = small
            send({"type": "event", "runId": self.id, "event": small})
        code = self.proc.wait()
        if _bridge is not None:
            _bridge.fail_all("The run ended.")
        send({"type": "done", "runId": self.id, "exitCode": code, "result": self.result,
              "cancelled": self.cancelled, "stderr": self.stderr_tail[-1500:] if (code or not self.result) else ""})
        shutil.rmtree(self.workdir, ignore_errors=True)
        RUNS.pop(self.id, None)

    def cancel(self):
        self.cancelled = True
        p = self.proc
        if not p or p.poll() is not None:
            return
        try:
            if IS_WIN:
                p.terminate()
            else:
                os.killpg(p.pid, signal.SIGINT)   # lets Claude finish the turn and report usage
        except OSError:
            pass

        def harder():
            time.sleep(8)
            if p.poll() is None:
                try:
                    if IS_WIN:
                        p.kill()
                    else:
                        os.killpg(p.pid, signal.SIGTERM)
                except OSError:
                    pass
        threading.Thread(target=harder, daemon=True).start()

    def kill(self):
        p = self.proc
        if p and p.poll() is None:
            try:
                if IS_WIN:
                    p.kill()
                else:
                    os.killpg(p.pid, signal.SIGKILL)
            except OSError:
                pass


RUNS = {}
_caffeinate = None


def save_file(msg):
    """Accuracy-test runner: write its results JSON into <extension>/test-results/ (fixed folder, safe file name)."""
    import re  # noqa: PLC0415
    name = re.sub(r"[^A-Za-z0-9._-]", "_", str(msg.get("name") or "results.json"))[:80]
    if not name.endswith(".json"):
        name += ".json"
    content = msg.get("content")
    if not isinstance(content, str):
        content = json.dumps(content, ensure_ascii=False, indent=1)
    try:
        os.makedirs(RESULTS_DIR, exist_ok=True)
        path = os.path.join(RESULTS_DIR, name)
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(content)
        os.replace(tmp, path)
        send({"type": "saved", "path": path, "bytes": len(content)})
    except OSError as e:
        send({"type": "saved", "error": str(e)})


def keep_awake(on):
    """Stop the computer from sleeping while a long accuracy test runs (released when Chrome closes the port)."""
    global _caffeinate
    ok = False
    try:
        if IS_WIN:
            import ctypes  # noqa: PLC0415
            flags = 0x80000000 | (0x00000001 if on else 0)          # ES_CONTINUOUS | ES_SYSTEM_REQUIRED
            ok = bool(ctypes.windll.kernel32.SetThreadExecutionState(flags))
        elif sys.platform == "darwin":
            if on and _caffeinate is None:
                _caffeinate = subprocess.Popen(["caffeinate", "-i", "-w", str(os.getpid())])
            elif not on and _caffeinate is not None:
                _caffeinate.terminate()
                _caffeinate = None
            ok = True
    except Exception as e:  # noqa: BLE001
        log("keep_awake failed", e)
    send({"type": "awake", "on": bool(on), "ok": ok})


def main():
    _stdio_binary()
    log("host start", HOST_VERSION, sys.version.split()[0], platform.system())
    while True:
        try:
            msg = read_msg()
        except Exception as e:  # noqa: BLE001
            log("bad message", e)
            break
        if msg is None:
            break
        t = msg.get("type")
        if t == "hello":
            threading.Thread(target=hello, args=(msg,), daemon=True).start()
        elif t == "run":
            r = Run(msg)
            RUNS[r.id] = r
            r.start()
        elif t == "tool_result":
            if _bridge is not None:
                _bridge.resolve(msg.get("callId"), msg.get("ok", True), msg.get("content", ""))
        elif t == "cancel":
            r = RUNS.get(msg.get("runId"))
            if r:
                r.cancel()
        elif t == "ping":
            send({"type": "pong"})
        elif t == "save":
            save_file(msg)
        elif t == "keep_awake":
            keep_awake(bool(msg.get("on")))
    # Chrome closed the connection: stop anything still running
    for r in list(RUNS.values()):
        r.kill()
    log("host exit")


if __name__ == "__main__":
    main()
