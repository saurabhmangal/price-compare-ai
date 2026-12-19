/* v2.2: call the model directly with the user's own API key, streamed, instead of through Claude Code.
   ApiBridge has the same shape as ClaudeBridge (claude.js): hello(), run(req, { onEvent, onStarted }), cancel(), disconnect(),
   and run() resolves with { exitCode, result } where result looks like the Claude CLI's final "result" message, so the
   rest of the extension (usage ledger, validation, retry) does not care which way the model was reached.
   Providers: Anthropic Messages API (Claude Haiku / Sonnet) and Google Gemini API (Gemini 4 Hydrogen, Gemini Flash).
   Gemini goes through the Interactions API (POST /v1beta/interactions, stream: true), Google's recommended API for new
   apps; if that endpoint is not available it falls back to models/{model}:streamGenerateContent.
   The key is kept in chrome.storage.local on this computer and sent only to the provider's own API host. */
(function (root) {
  'use strict';

  const ANTHROPIC_URL = 'https://api.anthropic.com';
  const GEMINI_URL = 'https://generativelanguage.googleapis.com';
  const ANTHROPIC_MODELS = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-5', opus: 'claude-opus-5-5' };
  // USD per million tokens (input, output), Anthropic list prices for prompts up to 100K tokens (Dec 2026)
  const PRICES = { 'claude-haiku-5-5': [0.10, 0.50], 'claude-sonnet-5-5': [2, 10], 'claude-opus-5-5': [4, 20],
    // Gemini API paid-tier list prices (Dec 2026); Hydrogen also has a free tier
    'gemini-4-hydrogen': [1.5, 7.5], 'gemini-4-neon': [3, 15], 'gemini-4-carbon': [4, 20] };
  const GEMINI_ALIASES = { hydrogen: 'gemini-4-hydrogen', neon: 'gemini-4-neon', carbon: 'gemini-4-carbon' };

  /** Which provider and model id a run uses: a model named gemini-* always goes to Gemini. */
  function resolve(settings, requested) {
    let m = String(requested || '').trim();
    if (GEMINI_ALIASES[m.toLowerCase()]) m = GEMINI_ALIASES[m.toLowerCase()];
    if (/^gemini/i.test(m)) return { provider: 'gemini', model: m };
    if (settings.provider === 'gemini') return { provider: 'gemini', model: settings.geminiModelName || 'gemini-4-hydrogen' };
    return { provider: 'anthropic', model: ANTHROPIC_MODELS[m.toLowerCase()] || m || ANTHROPIC_MODELS.haiku };
  }

  function costOf(settings, provider, model, inTok, outTok) {
    let p = PRICES[model];
    if (!p && provider === 'gemini') p = [Number(settings.geminiPriceIn), Number(settings.geminiPriceOut)];
    if (!p || !p.every((x) => isFinite(x))) return null;
    return (inTok * p[0] + outTok * p[1]) / 1e6;
  }

  function friendlyHttpError(provider, status, body) {
    let msg = '';
    try { const j = JSON.parse(body); msg = (j.error && (j.error.message || j.error.type)) || ''; } catch (e) { msg = String(body || '').slice(0, 200); }
    const name = provider === 'gemini' ? 'Gemini' : 'Anthropic';
    if (status === 401 || status === 403 || (status === 400 && /api key/i.test(msg))) return name + ' did not accept the API key (' + status + '). Check it in Settings.';
    if (status === 404) return name + ' does not know this model (' + status + '): ' + msg;
    if (status === 429) return name + ' rate limit or quota reached (429). Wait a minute, or check your plan. ' + msg;
    if (status === 529 || status === 503) return name + ' is overloaded right now (' + status + '). Try again shortly.';
    return name + ' API error ' + status + (msg ? ': ' + msg : '');
  }

  /** Read a fetch response body as server-sent events: calls onData(eventName, parsedJson) for each event. */
  async function readSse(res, onData) {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i).replace(/^\r?\n\r?\n/, '');
        let ev = 'message', data = '';
        for (const line of block.split(/\r?\n/)) {
          if (line.startsWith('event:')) ev = line.slice(6).trim();
          else if (line.startsWith('data:')) data += line.slice(5).trim();
        }
        if (!data || data === '[DONE]') continue;
        let j;
        try { j = JSON.parse(data); } catch (e) { continue; }
        onData(ev, j);
      }
    }
  }

  async function streamAnthropic(o) {
    const res = await fetch((o.baseUrl || ANTHROPIC_URL) + '/v1/messages', {
      method: 'POST', signal: o.signal,
      headers: {
        'content-type': 'application/json', 'x-api-key': o.key, 'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify({ model: o.model, max_tokens: o.maxTokens || 2000, system: o.system,
        messages: [{ role: 'user', content: o.prompt }], stream: true })
    });
    if (!res.ok) throw new Error(friendlyHttpError('anthropic', res.status, await res.text()));
    const out = { text: '', input: 0, output: 0, cacheRead: 0, cacheWrite: 0, model: o.model, stop: null, id: null };
    await readSse(res, (ev, j) => {
      if (j.type === 'message_start' && j.message) {
        const u = j.message.usage || {};
        out.id = j.message.id; out.model = j.message.model || out.model;
        out.input = u.input_tokens || 0; out.cacheRead = u.cache_read_input_tokens || 0; out.cacheWrite = u.cache_creation_input_tokens || 0;
        out.output = u.output_tokens || 0;
        o.onUsage && o.onUsage({ id: out.id, usage: u });
      } else if (j.type === 'content_block_delta' && j.delta && j.delta.type === 'text_delta') {
        out.text += j.delta.text; o.onDelta(j.delta.text);
      } else if (j.type === 'message_delta') {
        if (j.usage && j.usage.output_tokens != null) out.output = j.usage.output_tokens;
        if (j.delta) out.stop = j.delta.stop_reason;
      } else if (j.type === 'error') {
        throw new Error('Anthropic stream error: ' + ((j.error && j.error.message) || 'unknown'));
      }
    });
    return out;
  }

  /** Gemini Interactions API, streamed: step.delta events carry the text, interaction.completed carries the usage. */
  async function streamGeminiInteractions(o) {
    const res = await fetch((o.baseUrl || GEMINI_URL) + '/v1beta/interactions', {
      method: 'POST', signal: o.signal,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': o.key },
      body: JSON.stringify({
        model: o.model, input: o.prompt, system_instruction: o.system, stream: true,
        response_format: { type: 'text', mime_type: 'application/json' },
        generation_config: { max_output_tokens: o.maxTokens || 4000 }
      })
    });
    if (res.status === 404) { const e = new Error('interactions endpoint not found'); e.fallback = true; throw e; }
    if (!res.ok) throw new Error(friendlyHttpError('gemini', res.status, await res.text()));
    const out = { text: '', input: 0, output: 0, cacheRead: 0, cacheWrite: 0, model: o.model, stop: null, id: null };
    await readSse(res, (ev, j) => {
      const type = j.event_type || ev;
      if (type === 'error' || j.error) throw new Error('Gemini stream error: ' + ((j.error && (j.error.message || j.error.code)) || 'unknown'));
      if (type === 'step.delta' && j.delta && j.delta.type === 'text' && j.delta.text) {
        out.text += j.delta.text; o.onDelta(j.delta.text);
      }
      const it = j.interaction;
      if (it) {
        if (it.id) out.id = it.id;
        if (it.model) out.model = it.model;
        if (it.status && it.status !== 'in_progress') out.stop = it.status;
        const u = it.usage;
        if (u) {
          out.input = u.total_input_tokens || out.input;
          out.cacheRead = u.total_cached_tokens || 0;
          out.output = (u.total_output_tokens || 0) + (u.total_thought_tokens || 0);   // thinking tokens are billed as output
        }
      }
    });
    if (out.stop === 'incomplete') out.stop = 'MAX_TOKENS';
    return out;
  }

  /** Interactions API first; models/{model}:streamGenerateContent if the endpoint is missing or turned off in Settings. */
  async function streamGeminiAny(o) {
    if (o.geminiEndpoint === 'generateContent') return streamGemini(o);
    try { return await streamGeminiInteractions(o); } catch (e) { if (e && e.fallback) return streamGemini(o); throw e; }
  }

  async function streamGemini(o) {
    const url = (o.baseUrl || GEMINI_URL) + '/v1beta/models/' + encodeURIComponent(o.model) + ':streamGenerateContent?alt=sse';
    const res = await fetch(url, {
      method: 'POST', signal: o.signal,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': o.key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: o.system }] },
        contents: [{ role: 'user', parts: [{ text: o.prompt }] }],
        generationConfig: { responseMimeType: 'application/json', maxOutputTokens: o.maxTokens || 4000 }
      })
    });
    if (!res.ok) throw new Error(friendlyHttpError('gemini', res.status, await res.text()));
    const out = { text: '', input: 0, output: 0, cacheRead: 0, cacheWrite: 0, model: o.model, stop: null, id: null };
    await readSse(res, (ev, j) => {
      if (j.error) throw new Error('Gemini stream error: ' + (j.error.message || 'unknown'));
      const c = (j.candidates || [])[0];
      if (c && c.content && c.content.parts) {
        for (const p of c.content.parts) if (p.text && !p.thought) { out.text += p.text; o.onDelta(p.text); }
      }
      if (c && c.finishReason) out.stop = c.finishReason;
      const u = j.usageMetadata;
      if (u) {
        out.input = u.promptTokenCount || out.input;
        out.cacheRead = u.cachedContentTokenCount || 0;
        out.output = (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0);   // thinking tokens are billed as output
      }
      if (j.modelVersion) out.model = j.modelVersion;
    });
    return out;
  }

  class ApiBridge {
    constructor(settings, model) { this.s = settings; this.model = model; this.runs = new Map(); }

    /** Same role as ClaudeBridge.hello(): say whether a run can start. Makes no network call. */
    async hello() {
      const g = resolve(this.s, this.model).provider === 'gemini';
      const key = g ? this.s.geminiApiKey : this.s.anthropicApiKey;
      if (!key) return { error: 'No ' + (g ? 'Gemini' : 'Anthropic') + ' API key is set. Add one in Settings → Connection.' };
      return { hostVersion: 'api', api: true, auth: { loggedIn: true, authMethod: (g ? 'gemini' : 'anthropic') + '-api-key' } };
    }

    run(req, handlers = {}) {
      const runId = req.runId || ('api' + Date.now().toString(36));
      const ctl = new AbortController();
      this.runs.set(runId, ctl);
      handlers.onStarted && handlers.onStarted({ runId });
      const { provider, model } = resolve(this.s, req.model);
      const key = provider === 'gemini' ? this.s.geminiApiKey : this.s.anthropicApiKey;
      const ev = (e) => { try { handlers.onEvent && handlers.onEvent(e); } catch (x) { /* page handler problems must not break the stream */ } };
      const t0 = Date.now();
      const fail = (text, cancelled) => ({ exitCode: cancelled ? null : 1, cancelled: !!cancelled, error: cancelled ? null : text,
        result: cancelled ? null : { type: 'result', subtype: 'error_api', is_error: true, result: text, num_turns: 1, duration_api_ms: Date.now() - t0 } });
      if (!key) { this.runs.delete(runId); return Promise.resolve(fail('No ' + (provider === 'gemini' ? 'Gemini' : 'Anthropic') + ' API key is set. Add one in Settings.')); }
      ev({ kind: 'system', subtype: 'init', model, api: provider });
      const go = provider === 'gemini' ? streamGeminiAny : streamAnthropic;
      // If nothing at all arrives for a while, stop and say so, instead of waiting for ever.
      const waitSec = Number(this.s.apiFirstReplySeconds) || 90;
      let timedOut = false;
      let watchdog = setTimeout(() => { timedOut = true; ctl.abort(); }, waitSec * 1000);
      const heard = () => { if (watchdog) { clearTimeout(watchdog); watchdog = null; } };
      return go({
        key, model, geminiEndpoint: this.s.geminiEndpoint, system: req.systemPrompt, prompt: req.prompt, signal: ctl.signal, baseUrl: this.s.apiBaseUrl || '',
        onDelta: (text) => { heard(); ev({ kind: 'delta', text }); },
        onUsage: (u) => { heard(); ev({ kind: 'assistant', id: u.id, usage: u.usage, model }); }
      }).then((o) => {
        const cost = costOf(this.s, provider, model, o.input + o.cacheRead, o.output);
        const usage = { inputTokens: o.input, outputTokens: o.output, cacheReadInputTokens: o.cacheRead, cacheCreationInputTokens: o.cacheWrite, costUSD: cost || 0 };
        const truncated = o.stop === 'max_tokens' || o.stop === 'MAX_TOKENS';
        return { exitCode: 0, result: {
          type: 'result', subtype: 'success', is_error: false, result: o.text, num_turns: 1,
          duration_api_ms: Date.now() - t0, total_cost_usd: cost == null ? undefined : cost,
          usage: { input_tokens: o.input, output_tokens: o.output, cache_read_input_tokens: o.cacheRead, cache_creation_input_tokens: o.cacheWrite },
          modelUsage: { [o.model || model]: usage }, stop_reason: o.stop, truncated
        } };
      }).catch((e) => (e && e.name === 'AbortError'
        ? (timedOut ? fail('No reply from ' + model + ' after ' + waitSec + ' seconds, so the request was stopped. The model took the request but sent nothing back.') : fail('Stopped.', true))
        : fail(e && e.message ? e.message : String(e))))
        .finally(() => { heard(); this.runs.delete(runId); });
    }

    cancel(runId) { const c = this.runs.get(runId); if (c) c.abort(); }
    disconnect() { for (const c of this.runs.values()) c.abort(); this.runs.clear(); }
  }

  /** A free check that the key works: lists models (no tokens are used). */
  async function checkKey(settings, provider) {
    const base = settings.apiBaseUrl || (provider === 'gemini' ? GEMINI_URL : ANTHROPIC_URL);
    const key = provider === 'gemini' ? settings.geminiApiKey : settings.anthropicApiKey;
    if (!key) return { ok: false, text: 'No key entered.' };
    const res = provider === 'gemini'
      ? await fetch(base + '/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key } })
      : await fetch(base + '/v1/models?limit=100', { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' } });
    const body = await res.text();
    if (!res.ok) return { ok: false, text: friendlyHttpError(provider, res.status, body) };
    let ids = [];
    try { const j = JSON.parse(body); ids = provider === 'gemini' ? (j.models || []).map((m) => String(m.name).replace(/^models\//, '')) : (j.data || []).map((m) => m.id); } catch (e) { /* keep empty */ }
    const want = provider === 'gemini' ? (settings.geminiModelName || 'gemini-4-hydrogen') : 'claude-haiku-5-5';
    return { ok: true, text: 'Key works. ' + ids.length + ' models available' + (ids.length && !ids.includes(want) ? '; "' + want + '" is not in the list, so pick another model' : '') + '.', ids };
  }

  const PCApi = { ApiBridge, resolve, costOf, checkKey, PRICES, ANTHROPIC_MODELS, GEMINI_ALIASES };
  if (typeof module === 'object' && module.exports) module.exports = PCApi;
  else root.PCApi = PCApi;
})(typeof self !== 'undefined' ? self : this);
