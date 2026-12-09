/* Talks to the local helper (native messaging host "com.pricecompare.claude"), which runs the Claude CLI. */
(function (root) {
  'use strict';

  const HOST = 'com.pricecompare.claude';

  function explainDisconnect(msg) {
    const m = String(msg || '');
    if (/not found/i.test(m)) return { code: 'not_installed', text: 'The local helper is not installed. Run the installer in the extension\'s “host” folder, then reload the extension.' };
    if (/forbidden/i.test(m)) return { code: 'forbidden', text: 'The helper is installed for a different extension ID. Run the installer again with --extension-id ' + chrome.runtime.id + '.' };
    if (/exited/i.test(m)) return { code: 'host_exited', text: 'The helper stopped unexpectedly. Check that Python 3.8+ is installed, then run the installer again.' };
    return { code: 'disconnected', text: 'Lost the connection to the helper: ' + m };
  }

  class ClaudeBridge {
    constructor() {
      this.port = null;
      this.waiters = [];          // [{type, resolve, reject, timer}]
      this.runs = {};             // runId -> handlers
      this.lastError = null;
    }

    connect() {
      if (this.port) return;
      this.port = chrome.runtime.connectNative(HOST);
      this.port.onMessage.addListener((m) => this._onMessage(m));
      this.port.onDisconnect.addListener(() => {
        const err = explainDisconnect(chrome.runtime.lastError && chrome.runtime.lastError.message);
        this.lastError = err;
        this.port = null;
        for (const w of this.waiters.splice(0)) { clearTimeout(w.timer); w.reject(err); }
        for (const [id, h] of Object.entries(this.runs)) { h.reject(err); delete this.runs[id]; }
      });
    }

    disconnect() {
      if (this.port) { try { this.port.disconnect(); } catch (e) { /* already closed */ } }
      this.port = null;
    }

    _post(msg) {
      this.connect();
      this.port.postMessage(msg);
    }

    _wait(type, timeoutMs) {
      return new Promise((resolve, reject) => {
        const w = { type, resolve, reject };
        w.timer = setTimeout(() => {
          this.waiters = this.waiters.filter((x) => x !== w);
          reject({ code: 'timeout', text: 'The helper did not answer within ' + Math.round(timeoutMs / 1000) + ' s.' });
        }, timeoutMs);
        this.waiters.push(w);
      });
    }

    /** -> {hostVersion, claudePath, claudeVersion, auth:{loggedIn, authMethod, ...}, error} */
    async hello(claudePath) {
      const p = this._wait('hello', 45000);
      this._post({ type: 'hello', claudePath: claudePath || undefined });
      return p;
    }

    /**
     * Run the CLI once. handlers: onStarted(msg), onEvent(event), onToolCall(name, args) -> Promise<{ok, content}>
     * Resolves with the helper's `done` message: {exitCode, result, cancelled, stderr, error}.
     */
    run(req, handlers) {
      const runId = req.runId || ('r' + Date.now().toString(36));
      return new Promise((resolve, reject) => {
        this.runs[runId] = Object.assign({ resolve, reject }, handlers || {});
        try {
          this._post(Object.assign({ type: 'run', runId }, req));
        } catch (e) {
          delete this.runs[runId];
          reject(explainDisconnect(e && e.message));
        }
      });
    }

    /** Accuracy test: write a results file into <extension>/test-results/ through the helper. */
    async save(name, content) {
      const p = this._wait('saved', 30000);
      this._post({ type: 'save', name, content });
      return p;
    }

    /** Accuracy test: keep the computer awake while this connection is open. */
    async keepAwake(on) {
      const p = this._wait('awake', 10000);
      this._post({ type: 'keep_awake', on: !!on });
      return p;
    }

    cancel(runId) {
      if (this.port) this.port.postMessage({ type: 'cancel', runId });
    }

    _onMessage(m) {
      if (!m || !m.type) return;
      const w = this.waiters.find((x) => x.type === m.type);
      if (w) {
        this.waiters = this.waiters.filter((x) => x !== w);
        clearTimeout(w.timer);
        w.resolve(m);
        return;
      }
      const h = this.runs[m.runId] || (m.type === 'tool_call' && Object.values(this.runs)[0]);
      if (!h) return;
      if (m.type === 'started' && h.onStarted) h.onStarted(m);
      else if (m.type === 'event' && h.onEvent) h.onEvent(m.event);
      else if (m.type === 'tool_call') this._tool(h, m);
      else if (m.type === 'done') { delete this.runs[m.runId]; h.resolve(m); }
      else if (m.type === 'error' && h.onEvent) h.onEvent({ kind: 'helper_error', message: m.message });
    }

    async _tool(h, m) {
      let res;
      try {
        res = h.onToolCall ? await h.onToolCall(m.name, m.args || {}) : { ok: false, content: 'No tool handler' };
      } catch (e) {
        res = { ok: false, content: 'Tool failed: ' + (e && e.message || e) };
      }
      if (this.port) {
        this.port.postMessage({ type: 'tool_result', callId: m.callId, ok: res.ok !== false,
          content: typeof res.content === 'string' ? res.content : JSON.stringify(res.content) });
      }
    }
  }

  root.ClaudeBridge = ClaudeBridge;
  root.PCAI_HOST_NAME = HOST;
})(globalThis);
