// provider.js — one text-generation call with a bounded timeout. Provider
// response bodies are never logged or returned (they can quote the request).
const DEFAULT_MODEL = 'claude-sonnet-4-6';

class ProviderError extends Error {
  constructor(kind, status) { super(kind); this.kind = kind; this.status = status; }
}

async function callModel({ env, fetchImpl, model, system, user, maxTokens, timeoutMs }) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: model || DEFAULT_MODEL, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] }),
    });
    if (!res.ok) throw new ProviderError('status', res.status);
    const data = await res.json();
    const text = Array.isArray(data && data.content) ? data.content.filter((c) => c && c.type !== 'thinking').map((c) => c.text || '').join('') : '';
    if (data && data.stop_reason === 'max_tokens') throw new ProviderError('truncated');
    return text;
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    throw new ProviderError(e && e.name === 'AbortError' ? 'timeout' : 'network');
  } finally {
    clearTimeout(t);
  }
}

module.exports = { callModel, ProviderError, DEFAULT_MODEL };
