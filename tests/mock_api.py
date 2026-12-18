#!/usr/bin/env python3
"""A stand-in for the Anthropic Messages API, used only to test the plumbing without spending money.

The real Claude CLI is pointed at it with ANTHROPIC_BASE_URL. It answers the way a model would for the two
modes of the extension, following a fixed script:
  * LLM mode (the request offers the StructuredOutput tool): picks, per site, the first listing whose title
    contains every word of the searched product, and returns it through StructuredOutput.
  * Agent mode (the request offers mcp__pc__search_site): searches every site in parallel, opens one chosen
    listing, then calls submit_comparison.
Token counts are rough (characters / 4) so the CLI's cost estimate has realistic magnitudes.
Usage: python3 mock_api.py PORT [LOGFILE]
"""
import json
import os
import re
import sys
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LOG = sys.argv[2] if len(sys.argv) > 2 else None
CHUNK_DELAY = float(os.environ.get("MOCK_CHUNK_DELAY", "0.02"))


def log(*a):
    if LOG:
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(" ".join(str(x) for x in a) + "\n")


def words(s):
    return [w for w in re.findall(r"[a-z0-9]+", s.lower()) if w not in {"for", "and", "the", "with"}]


def text_of(content):
    if isinstance(content, str):
        return content
    out = []
    for b in content or []:
        if b.get("type") == "text":
            out.append(b.get("text", ""))
        elif b.get("type") == "tool_result":
            c = b.get("content")
            if isinstance(c, list):
                out.append(" ".join(x.get("text", "") for x in c if isinstance(x, dict)))
            else:
                out.append(str(c or ""))
    return "\n".join(out)


def first_user_text(body):
    for m in body.get("messages", []):
        if m.get("role") == "user":
            t = text_of(m.get("content"))
            if "Product" in t or "product" in t:
                return t
    return text_of(body["messages"][0].get("content")) if body.get("messages") else ""


def product_of(prompt):
    m = re.search(r"Product(?: searched)?:\s*(.+)", prompt)
    return m.group(1).strip().strip('"“”') if m else ""


def sites_of(prompt):
    m = re.search(r"Sites(?: to check)?:\s*(.+)", prompt)
    if not m:
        return ["flipkart", "myntra", "meesho", "ajio"]
    return [s for s in ("flipkart", "myntra", "meesho", "ajio") if s in m.group(1).lower()]


def tool_uses(body):
    out = []
    for m in body.get("messages", []):
        if m.get("role") == "assistant" and isinstance(m.get("content"), list):
            out += [b for b in m["content"] if b.get("type") == "tool_use"]
    return out


def tool_results(body):
    res = {}
    for m in body.get("messages", []):
        if m.get("role") == "user" and isinstance(m.get("content"), list):
            for b in m["content"]:
                if b.get("type") == "tool_result":
                    res[b.get("tool_use_id")] = text_of([b])
    return res


def pick(product, listings):
    want = words(product)
    for l in listings:
        have = set(words(l.get("title", "") + " " + (l.get("brand") or "")))
        if all(w in have for w in want):
            return l
    return None


def llm_sites(prompt, product):
    sites = []
    for site, prefix in (("flipkart", "fk"), ("myntra", "my"), ("meesho", "ms"), ("ajio", "aj")):
        lines = re.findall(r"\[(" + prefix + r"\d+)\]\s*(.+)", prompt)
        listings = [{"id": i, "title": t.split(" | ")[0]} for i, t in lines]
        hit = pick(product, listings)
        if "pickpack" in product.lower():         # test hook: choose a multi-pack listing so the variant check must reject it
            hit = next((x for x in listings if "pack of" in x["title"].lower()), None)
        if lines or site in prompt.lower():
            sites.append({"site": site, "match_id": hit["id"] if hit else None,
                          "confidence": "high" if hit else "medium",
                          "reason": ("Title names every searched word: " + hit["title"][:80]) if hit
                          else "No listing is this exact product.",
                          "caveat": ""})
    return sites


def system_text(body):
    s = body.get("system")
    return s if isinstance(s, str) else " ".join(b.get("text", "") for b in s or [] if isinstance(b, dict))


def respond(body):
    """Return (content_blocks, stop_reason) for this request."""
    names = [t.get("name") for t in body.get("tools") or []]
    prompt = first_user_text(body)
    product = product_of(prompt)
    if "Reply with ONE JSON object" in system_text(body) and not names:   # v2: JSON as plain text
        retry = "rejected by the validator" in prompt
        out = {"sites": llm_sites(prompt, product), "summary": "Mock comparison for " + product}
        if "badjson" in product.lower() and not retry and out["sites"]:     # first reply breaks the schema on purpose
            out["sites"][0]["confidence"] = "very sure"
            out["sites"][-1]["price"] = 999
        if "brokenjson" in product.lower() and not retry:
            return [{"type": "text", "text": "Here you go: " + json.dumps(out)[:-3]}], "end_turn"
        return [{"type": "text", "text": json.dumps(out, indent=1)}], "end_turn"
    if "StructuredOutput" in names:
        if tool_uses(body):
            return [{"type": "text", "text": "Done."}], "end_turn"
        sites = []
        for site, prefix in (("flipkart", "fk"), ("myntra", "my"), ("meesho", "ms"), ("ajio", "aj")):
            lines = re.findall(r"\[(" + prefix + r"\d+)\]\s*(.+)", prompt)
            listings = [{"id": i, "title": t.split(" | ")[0]} for i, t in lines]
            hit = pick(product, listings)
            if lines or site in prompt.lower():
                sites.append({"site": site, "match_id": hit["id"] if hit else None,
                              "confidence": "high" if hit else "medium",
                              "reason": ("Title names every searched word: " + hit["title"][:80]) if hit
                              else "No listing is this exact product.",
                              "caveat": ""})
        return [{"type": "tool_use", "id": "toolu_" + uuid.uuid4().hex[:20], "name": "StructuredOutput",
                 "input": {"sites": sites, "summary": "Mock comparison for " + product}}], "tool_use"
    if "mcp__pc__search_site" in names:
        used = tool_uses(body)
        results = tool_results(body)
        searches = [u for u in used if u["name"] == "mcp__pc__search_site"]
        opened = [u for u in used if u["name"] == "mcp__pc__open_listing"]
        submitted = [u for u in used if u["name"] == "mcp__pc__submit_comparison"]
        if submitted:
            return [{"type": "text", "text": "Comparison submitted."}], "end_turn"
        if not searches:
            blocks = [{"type": "text", "text": "I'll search each site for the product."}]
            for s in sites_of(prompt):
                blocks.append({"type": "tool_use", "id": "toolu_" + uuid.uuid4().hex[:20],
                               "name": "mcp__pc__search_site", "input": {"site": s, "query": product}})
            return blocks, "tool_use"
        chosen = {}
        for u in searches:
            try:
                data = json.loads(results.get(u["id"], "{}"))
            except ValueError:
                data = {}
            hit = pick(product, data.get("listings") or [])
            chosen[u["input"]["site"]] = hit
        if not opened:
            first = next((h for h in chosen.values() if h), None)
            if first:
                return [{"type": "text", "text": "Checking the product page of the best match."},
                        {"type": "tool_use", "id": "toolu_" + uuid.uuid4().hex[:20],
                         "name": "mcp__pc__open_listing", "input": {"listing_id": first["id"]}}], "tool_use"
        res = [{"site": s, "listing_id": h["id"] if h else None, "confidence": "high" if h else "medium",
                "reason": "Exact product" if h else "Not listed on this site", "caveat": ""}
               for s, h in chosen.items()]
        return [{"type": "tool_use", "id": "toolu_" + uuid.uuid4().hex[:20], "name": "mcp__pc__submit_comparison",
                 "input": {"results": res, "summary": "Mock agent comparison for " + product}}], "tool_use"
    return [{"type": "text", "text": "OK"}], "end_turn"


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def end_headers(self):          # v2.2: the extension calls the API straight from its pages
        self.send_header("access-control-allow-origin", "*")
        self.send_header("access-control-allow-headers", "*")
        self.send_header("access-control-allow-methods", "GET, POST, OPTIONS")
        BaseHTTPRequestHandler.end_headers(self)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("content-length", "0")
        self.end_headers()

    def _bad_key(self):
        k = self.headers.get("x-api-key") or self.headers.get("x-goog-api-key")
        return k == "bad-key"

    def _json(self, code, obj):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self._bad_key():
            return self._json(401, {"type": "error", "error": {"type": "authentication_error", "message": "invalid x-api-key"}})
        if self.path.startswith("/v1/models"):
            return self._json(200, {"data": [{"id": "claude-haiku-5-5"}, {"id": "claude-sonnet-5-5"}], "has_more": False})
        if self.path.startswith("/v1beta/models"):
            return self._json(200, {"models": [{"name": "models/gemini-flash-latest"}]})
        self._json(404, {"type": "error", "error": {"type": "not_found_error", "message": "not found"}})

    def gemini(self, path, body):
        """v2.2: Gemini streamGenerateContent (alt=sse), answered with the same logic as the Anthropic path."""
        model = path.split("/models/")[1].split(":")[0]
        system = " ".join(p.get("text", "") for p in (body.get("systemInstruction") or {}).get("parts", []))
        prompt = " ".join(p.get("text", "") for c in body.get("contents", []) for p in c.get("parts", []))
        blocks, _ = respond({"system": system, "messages": [{"role": "user", "content": prompt}]})
        text = "".join(b.get("text", "") for b in blocks if b["type"] == "text")
        in_tok = max(50, len(system + prompt) // 4)
        log("gemini request", model, "in", in_tok)
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.send_header("connection", "close")
        self.end_headers()
        for k in range(0, len(text), 24):
            chunk = {"candidates": [{"content": {"role": "model", "parts": [{"text": text[k:k + 24]}]}}],
                     "usageMetadata": {"promptTokenCount": in_tok, "candidatesTokenCount": max(1, k // 4)},
                     "modelVersion": model}
            if k + 24 >= len(text):
                chunk["candidates"][0]["finishReason"] = "STOP"
                chunk["usageMetadata"]["candidatesTokenCount"] = max(10, len(text) // 4)
            self.wfile.write(("data: %s\r\n\r\n" % json.dumps(chunk)).encode())
            self.wfile.flush()
            time.sleep(CHUNK_DELAY)
        self.close_connection = True

    def interactions(self, body):
        """Gemini Interactions API (POST /v1beta/interactions, stream: true): step.delta events, then interaction.completed."""
        model = body.get("model", "?")
        system = body.get("system_instruction") or ""
        prompt = body.get("input") if isinstance(body.get("input"), str) else json.dumps(body.get("input"))
        blocks, _ = respond({"system": system, "messages": [{"role": "user", "content": prompt}]})
        text = "".join(b.get("text", "") for b in blocks if b["type"] == "text")
        in_tok = max(50, len(system + prompt) // 4)
        log("gemini interactions request", model, "in", in_tok)
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.send_header("connection", "close")
        self.end_headers()

        def ev(name, data):
            data["event_type"] = name
            self.wfile.write(("event: %s\ndata: %s\n\n" % (name, json.dumps(data))).encode())
            self.wfile.flush()
        iid = "v1_mock%d" % int(time.time() * 1000)
        ev("interaction.created", {"interaction": {"id": iid, "status": "in_progress", "object": "interaction", "model": model}})
        ev("step.start", {"index": 0, "step": {"type": "model_output"}})
        for k in range(0, len(text), 24):
            ev("step.delta", {"index": 0, "delta": {"type": "text", "text": text[k:k + 24]}})
            time.sleep(CHUNK_DELAY)
        ev("step.stop", {"index": 0})
        ev("interaction.completed", {"interaction": {"id": iid, "status": "completed", "object": "interaction", "model": model,
            "usage": {"total_input_tokens": in_tok, "total_output_tokens": max(10, len(text) // 4), "total_thought_tokens": 0,
                      "total_cached_tokens": 0, "total_tokens": in_tok + max(10, len(text) // 4)}}})
        self.wfile.write(b"event: done\ndata: [DONE]\n\n")
        self.wfile.flush()
        self.close_connection = True

    def do_HEAD(self):
        self.send_response(200)
        self.send_header("content-length", "0")
        self.end_headers()

    def do_POST(self):
        n = int(self.headers.get("content-length", "0"))
        body = json.loads(self.rfile.read(n) or b"{}")
        path = self.path.split("?")[0]
        if self._bad_key():
            return self._json(401, {"type": "error", "error": {"type": "authentication_error", "message": "invalid x-api-key"}})
        if ":streamGenerateContent" in path:
            return self.gemini(path, body)
        if path.endswith("/v1beta/interactions"):
            return self.interactions(body)
        if path.endswith("/count_tokens"):
            return self._json(200, {"input_tokens": len(json.dumps(body)) // 4})
        if not path.endswith("/v1/messages"):
            return self._json(404, {"type": "error", "error": {"type": "not_found_error", "message": path}})
        model = body.get("model", "claude-sonnet-5-5")
        dump = json.dumps(body.get("messages", []))[:4000]
        if "limitstorm" in dump:            # first two calls for this product hit a rate limit
            H.storm = getattr(H, "storm", 0) + 1
            if H.storm <= 2:
                log("429 for limitstorm", H.storm)
                data = json.dumps({"type": "error", "error": {"type": "rate_limit_error",
                                   "message": "Number of request tokens has exceeded your per-minute rate limit"}}).encode()
                self.send_response(429)
                self.send_header("content-type", "application/json")
                self.send_header("retry-after", "1")
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
        blocks, stop = respond(body)
        if "slowtest" in json.dumps(body.get("messages", []))[:4000]:
            time.sleep(8)   # lets the end-to-end test press Stop while a request is in flight
        in_tok = max(50, len(json.dumps(body.get("messages", [])) + json.dumps(body.get("system", ""))) // 4)
        out_tok = max(10, len(json.dumps(blocks)) // 4)
        log("request", model, [t.get("name") for t in body.get("tools") or []][:6], "->",
            [b.get("name") or b["type"] for b in blocks], "in", in_tok)
        msg_id = "msg_" + uuid.uuid4().hex[:20]
        usage = {"input_tokens": in_tok, "output_tokens": out_tok, "cache_creation_input_tokens": 0,
                 "cache_read_input_tokens": 0}
        if not body.get("stream"):
            return self._json(200, {"id": msg_id, "type": "message", "role": "assistant", "model": model,
                                    "content": blocks, "stop_reason": stop, "stop_sequence": None, "usage": usage})
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.send_header("cache-control", "no-cache")
        self.send_header("connection", "close")
        self.end_headers()

        def ev(name, data):
            self.wfile.write(("event: %s\ndata: %s\n\n" % (name, json.dumps(data))).encode())
            self.wfile.flush()

        start_usage = dict(usage, output_tokens=1)
        ev("message_start", {"type": "message_start", "message": {
            "id": msg_id, "type": "message", "role": "assistant", "model": model, "content": [],
            "stop_reason": None, "stop_sequence": None, "usage": start_usage}})
        for i, b in enumerate(blocks):
            if b["type"] == "text":
                ev("content_block_start", {"type": "content_block_start", "index": i,
                                           "content_block": {"type": "text", "text": ""}})
                t = b["text"]
                for k in range(0, len(t), 24):      # small chunks with a pause, so streaming is visible
                    ev("content_block_delta", {"type": "content_block_delta", "index": i,
                                               "delta": {"type": "text_delta", "text": t[k:k + 24]}})
                    time.sleep(CHUNK_DELAY)
            else:
                ev("content_block_start", {"type": "content_block_start", "index": i, "content_block": {
                    "type": "tool_use", "id": b["id"], "name": b["name"], "input": {}}})
                ev("content_block_delta", {"type": "content_block_delta", "index": i, "delta": {
                    "type": "input_json_delta", "partial_json": json.dumps(b["input"])}})
            ev("content_block_stop", {"type": "content_block_stop", "index": i})
        ev("message_delta", {"type": "message_delta", "delta": {"stop_reason": stop, "stop_sequence": None},
                             "usage": {"output_tokens": out_tok}})
        ev("message_stop", {"type": "message_stop"})
        self.close_connection = True


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()
