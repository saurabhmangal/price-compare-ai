#!/usr/bin/env python3
"""MCP server (stdio) that the Claude CLI starts in agent mode.

It exposes the browser tools the extension defines (search a marketplace, open a listing, submit the answer).
Each tool call is passed over a local TCP connection to pc_host.py, which hands it to the extension in Chrome
and returns the extension's answer. The server itself never touches the network beyond 127.0.0.1.

Environment (set by pc_host.py in the MCP config):
  PC_BRIDGE_PORT   port of the host's local bridge
  PC_BRIDGE_TOKEN  shared secret for that bridge
  PC_TOOLS_FILE    JSON file with the tool definitions [{name, description, inputSchema}]
Python 3.8+ standard library only.
"""
import json
import os
import socket
import sys
import threading

SERVER_INFO = {"name": "price-compare-browser", "version": "1.0.0"}
SUPPORTED = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]
TOOL_TIMEOUT = 170  # seconds; the extension may need to open and read a slow page

_out_lock = threading.Lock()


def send(msg):
    data = json.dumps(msg, ensure_ascii=False)
    with _out_lock:
        sys.stdout.write(data + "\n")
        sys.stdout.flush()


def log(*a):
    print("[pc_mcp]", *a, file=sys.stderr, flush=True)


def load_tools():
    path = os.environ.get("PC_TOOLS_FILE", "")
    try:
        with open(path, "r", encoding="utf-8") as f:
            tools = json.load(f)
    except Exception as e:  # noqa: BLE001
        log("cannot read tools file", path, e)
        tools = []
    out = []
    for t in tools:
        out.append({
            "name": t["name"],
            "description": t.get("description", ""),
            "inputSchema": t.get("inputSchema") or {"type": "object", "properties": {}},
        })
        if t.get("annotations"):
            out[-1]["annotations"] = t["annotations"]   # readOnlyHint lets the CLI run searches in parallel
    return out


def call_bridge(name, args):
    port = int(os.environ.get("PC_BRIDGE_PORT", "0"))
    token = os.environ.get("PC_BRIDGE_TOKEN", "")
    req = json.dumps({"token": token, "name": name, "args": args}, ensure_ascii=False) + "\n"
    with socket.create_connection(("127.0.0.1", port), timeout=10) as s:
        s.settimeout(TOOL_TIMEOUT)
        s.sendall(req.encode("utf-8"))
        buf = b""
        while not buf.endswith(b"\n"):
            chunk = s.recv(65536)
            if not chunk:
                break
            buf += chunk
    if not buf:
        raise RuntimeError("the browser bridge closed the connection")
    return json.loads(buf.decode("utf-8"))


def handle_call(msg_id, params):
    name = params.get("name", "")
    args = params.get("arguments") or {}
    try:
        res = call_bridge(name, args)
        text = res.get("content", "")
        if not isinstance(text, str):
            text = json.dumps(text, ensure_ascii=False)
        send({"jsonrpc": "2.0", "id": msg_id, "result": {
            "content": [{"type": "text", "text": text}],
            "isError": not res.get("ok", False),
        }})
    except Exception as e:  # noqa: BLE001
        send({"jsonrpc": "2.0", "id": msg_id, "result": {
            "content": [{"type": "text", "text": "Tool failed: %s" % e}],
            "isError": True,
        }})


def main():
    tools = load_tools()
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        method = msg.get("method")
        msg_id = msg.get("id")
        if method == "initialize":
            requested = (msg.get("params") or {}).get("protocolVersion")
            version = requested if requested in SUPPORTED else SUPPORTED[1]
            send({"jsonrpc": "2.0", "id": msg_id, "result": {
                "protocolVersion": version,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": SERVER_INFO,
                "instructions": "Browser tools for comparing one product's price on Flipkart, Myntra and Meesho.",
            }})
        elif method == "tools/list":
            send({"jsonrpc": "2.0", "id": msg_id, "result": {"tools": tools}})
        elif method == "tools/call":
            threading.Thread(target=handle_call, args=(msg_id, msg.get("params") or {}), daemon=True).start()
        elif method == "ping":
            send({"jsonrpc": "2.0", "id": msg_id, "result": {}})
        elif msg_id is not None and method is not None:
            send({"jsonrpc": "2.0", "id": msg_id, "error": {"code": -32601, "message": "Method not found: %s" % method}})
        # notifications (no id) need no answer


if __name__ == "__main__":
    try:
        sys.stdin.reconfigure(encoding="utf-8")
        sys.stdout.reconfigure(encoding="utf-8")
    except AttributeError:
        pass
    main()
