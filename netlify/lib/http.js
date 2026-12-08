// http.js — shared helpers for the password-protected functions.
// Every private response carries Cache-Control: no-store. Request bodies are
// never logged.
const crypto = require('crypto');

const NO_STORE = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

function json(statusCode, payload) {
  return { statusCode, headers: { ...NO_STORE }, body: JSON.stringify(payload) };
}

// Constant-time comparison (hash first so lengths don't leak).
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  return crypto.timingSafeEqual(
    crypto.createHash('sha256').update(a).digest(),
    crypto.createHash('sha256').update(b).digest()
  );
}

// An unset TOOL_PASSWORD denies every request.
function passwordOk(env, password) {
  return Boolean(env.TOOL_PASSWORD) && typeof password === 'string' && password.length > 0
    && safeEqual(password, env.TOOL_PASSWORD);
}

const MAX_BODY_BYTES = 200 * 1024;

// Parses a POST body. Returns { body } or { response } (an error response).
function readJsonPost(event) {
  if (event.httpMethod !== 'POST') return { response: { statusCode: 405, headers: { ...NO_STORE, 'Content-Type': 'text/plain' }, body: 'Method Not Allowed' } };
  const raw = event.body || '{}';
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) return { response: json(413, { error: 'Request too large' }) };
  try {
    const body = JSON.parse(event.isBase64Encoded ? Buffer.from(raw, 'base64').toString('utf8') : raw);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('shape');
    return { body };
  } catch {
    return { response: json(400, { error: 'Invalid request' }) };
  }
}

const unauthorized = () => json(401, { error: 'Incorrect password' });

class DeadlineError extends Error {}

// Resolves with the promise's value, or rejects with DeadlineError after ms.
// The underlying work cannot always be cancelled (e.g. a storage read); its
// late result or error is ignored.
function withDeadline(promise, ms) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new DeadlineError('deadline')), Math.max(0, ms)); });
  const work = Promise.resolve(promise);
  work.catch(() => {}); // a late failure must not surface as an unhandled rejection
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

const tooSlow = () => json(504, { error: 'The server took too long to respond. Try again.', retryable: true });

module.exports = { json, safeEqual, passwordOk, readJsonPost, unauthorized, withDeadline, DeadlineError, tooSlow, NO_STORE, MAX_BODY_BYTES };
