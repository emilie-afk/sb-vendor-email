// shopify-catalog.js — reads PUBLIC product details (title, URL, images, price,
// storefront availability) for the configured gifts from the store's public
// storefront endpoint /products/<handle>.js. Server-side only; the store origin
// comes from the private configuration, never from a request.
//
// Follows the same timeout and no-redirect rules as the team's existing public
// storefront reader, as a standalone copy: no dependency on another app's
// interface or credentials.
//
// Results are cached in memory with a last-refreshed time. When a refresh
// fails, the previous data is kept and marked stale; prices are only treated
// as current when fresh. Storefront availability is not proof that a large or
// customized order can be fulfilled.

const TTL_MS = 6 * 60 * 60 * 1000;          // refresh after 6 hours
const PRICE_FRESH_MS = 24 * 60 * 60 * 1000;  // never present older prices as current
const REQUEST_TIMEOUT_MS = 5000;
const CONCURRENCY = 4;

let state = { origin: null, items: new Map(), refreshedAt: 0, lastAttemptAt: 0, lastError: null };

function absolute(origin, src) {
  if (typeof src !== 'string' || !src) return null;
  try {
    const u = new URL(src.startsWith('//') ? 'https:' + src : src, origin);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch { return null; }
}

function normalize(origin, handle, p) {
  if (!p || typeof p !== 'object' || !Number.isSafeInteger(p.id)) throw new Error('shape');
  const images = (Array.isArray(p.images) ? p.images : []).map((s) => absolute(origin, typeof s === 'string' ? s : s && s.src)).filter(Boolean).slice(0, 6);
  const priceMin = Number.isInteger(p.price_min) ? p.price_min : Number.isInteger(p.price) ? p.price : null;
  return {
    handle,
    productId: p.id,
    title: String(p.title || '').slice(0, 200),
    images,
    priceCents: priceMin != null && priceMin >= 0 ? priceMin : null,
    priceVaries: Boolean(p.price_varies),
    available: p.available === true ? true : p.available === false ? false : null,
  };
}

async function getOne(fetchImpl, origin, handle, signal, timeoutMs) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  const onAbort = () => ctrl.abort();
  if (signal) signal.addEventListener('abort', onAbort);
  try {
    const res = await fetchImpl(`${origin}/products/${encodeURIComponent(handle)}.js`, {
      signal: ctrl.signal, redirect: 'manual', headers: { accept: 'application/json' },
    });
    if (res.status === 404) return { handle, error: 'not_found' };
    if (!res.ok) return { handle, error: `http_${res.status}` };
    return { handle, item: normalize(origin, handle, await res.json()) };
  } catch (e) {
    return { handle, error: e && e.name === 'AbortError' ? 'timeout' : 'network' };
  } finally {
    clearTimeout(t);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

// Fetches the given handles within budgetMs in total. Requests still running
// at the deadline are aborted; their previous data (if any) is kept, marked failed.
async function refresh({ origin, handles, fetchImpl, now, budgetMs, full }) {
  if (state.origin !== origin) state = { origin, items: new Map(), refreshedAt: 0, lastAttemptAt: 0, lastError: null };
  const results = [];
  const queue = [...new Set(handles)];
  const overall = new AbortController();
  const stop = setTimeout(() => overall.abort(), budgetMs);
  async function worker() {
    while (queue.length) {
      const h = queue.shift();
      if (overall.signal.aborted) { results.push({ handle: h, error: 'timeout' }); continue; }
      results.push(await getOne(fetchImpl, origin, h, overall.signal, Math.min(REQUEST_TIMEOUT_MS, budgetMs)));
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
  } finally {
    clearTimeout(stop);
  }
  let failures = 0;
  for (const r of results) {
    const prev = state.items.get(r.handle);
    if (r.item) state.items.set(r.handle, { ...r.item, fetchedAt: now, triedAt: now, error: null });
    else {
      failures++;
      state.items.set(r.handle, prev ? { ...prev, triedAt: now, error: r.error } : { handle: r.handle, error: r.error, fetchedAt: 0, triedAt: now });
    }
  }
  if (full) {
    state.lastAttemptAt = now;
    if (failures < results.length) state.refreshedAt = now;
    state.lastError = failures ? `${failures} of ${results.length} products could not be refreshed` : null;
  }
  if (failures) console.error('shopify refresh:', failures, 'of', results.length, 'failed');
}

// Returns a snapshot for the configured gifts.
//  - Without giftIds (gift library): refreshes every gift when the cache is old,
//    when forced, or when a configured handle has never been fetched.
//  - With giftIds (generation): refreshes only those gifts, and only when they
//    are missing, out of date or failed, within budgetMs.
async function getCatalog(config, { fetchImpl = fetch, now = Date.now(), force = false, giftIds = null, budgetMs = 15000 } = {}) {
  const origin = config.store.origin.replace(/\/$/, '');
  if (state.origin !== origin) state = { origin, items: new Map(), refreshedAt: 0, lastAttemptAt: 0, lastError: null };
  if (giftIds) {
    const handles = config.gifts.filter((g) => giftIds.includes(g.id)).map((g) => g.shopify.handle);
    const due = handles.filter((h) => {
      const it = state.items.get(h);
      if (!it) return true;
      const expired = !it.fetchedAt || it.error || now - it.fetchedAt > TTL_MS;
      return expired && (force || now - (it.triedAt || 0) >= 60 * 1000);
    });
    if (due.length && budgetMs > 0) await refresh({ origin, handles: due, fetchImpl, now, budgetMs, full: false });
  } else {
    const handles = config.gifts.map((g) => g.shopify.handle);
    const missing = handles.some((h) => !state.items.has(h));
    const old = now - state.refreshedAt > TTL_MS;
    const recentlyTried = now - state.lastAttemptAt < 60 * 1000;
    if (force || missing || (old && !recentlyTried)) await refresh({ origin, handles, fetchImpl, now, budgetMs, full: true });
  }
  return snapshot(config, now);
}

function snapshot(config, now) {
  const byGift = {};
  for (const g of config.gifts) {
    const it = state.items.get(g.shopify.handle) || null;
    // A different product at this handle: none of its storefront facts are used.
    const mismatch = Boolean(it && it.productId && it.productId !== g.shopify.productId);
    const fresh = Boolean(!mismatch && it && it.fetchedAt && !it.error && now - it.fetchedAt <= PRICE_FRESH_MS);
    byGift[g.id] = {
      title: !mismatch && it && it.title ? it.title : null,
      images: !mismatch && it && it.images ? it.images : [],
      priceCents: fresh ? it.priceCents : null,
      priceVaries: fresh ? it.priceVaries : false,
      available: fresh ? it.available : null,
      fetchedAt: it && it.fetchedAt ? new Date(it.fetchedAt).toISOString() : null,
      stale: !fresh,
      idMismatch: mismatch,
      error: mismatch ? 'product_id_mismatch' : it ? it.error : 'not_fetched',
    };
  }
  return {
    refreshedAt: state.refreshedAt ? new Date(state.refreshedAt).toISOString() : null,
    stale: !state.refreshedAt || now - state.refreshedAt > PRICE_FRESH_MS || Boolean(state.lastError),
    note: state.lastError,
    byGift,
  };
}

function formatPrice(cents, varies) {
  if (cents == null) return null;
  const s = `$${(cents / 100).toFixed(2)}`;
  return varies ? `From ${s}` : s;
}

module.exports = { getCatalog, formatPrice, _reset: () => { state = { origin: null, items: new Map(), refreshedAt: 0, lastAttemptAt: 0, lastError: null }; }, TTL_MS, PRICE_FRESH_MS };
