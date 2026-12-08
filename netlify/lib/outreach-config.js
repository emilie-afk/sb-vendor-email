// outreach-config.js — the private outreach configuration: writing rules, stage
// instructions, audience presets and the approved gift list. It is separate
// from VENDOR_REPLY_GUIDE and never part of Git or the published site.
//
// Where it is read from (server only, after the password check):
//   1. VENDOR_OUTREACH_CONFIG  — single-line JSON in a Functions-scoped variable
//      (only practical for small configs: Netlify functions share a 4 KB limit
//      for all environment variables);
//   2. otherwise Netlify Blobs, store OUTREACH_CONFIG_STORE (default
//      "vendor-outreach"), key OUTREACH_CONFIG_KEY (default "config.json").
//      Blobs are private to the site; they are not served as static files.
//
// Shape: docs/outreach-config.example.json (fictional). The validator reports
// field paths only, never values.

const ORDER_TYPES = ['bulk', 'individual'];
const STAGES = ['intro', 'mockup', 'ordering'];
const CUSTOMIZATIONS = ['potText', 'potLogo', 'cardDesign', 'handwrittenMessage', 'brandedCareCard'];
const DELIVERY = ['oneLocation', 'multipleAddresses', 'individualRecipient'];
const PROCESSING_TYPES = ['processing_time', 'delivery_time'];
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const HANDLE = /^[a-z0-9][a-z0-9-]{0,254}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const isStr = (v, max = 20000) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const isBool = (v) => typeof v === 'boolean';
const isDate = (v) => typeof v === 'string' && DATE.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'))
  && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;

// https only, and only to an allowed host.
function linkOk(url, hosts) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password && hosts.includes(u.hostname.toLowerCase());
  } catch { return false; }
}

function validateConfig(c) {
  const errors = [];
  const err = (path) => { if (errors.length < 50) errors.push(path); };
  if (!c || typeof c !== 'object' || Array.isArray(c)) return ['(root)'];
  if (c.version !== 1) err('version');
  if (c.model != null && !(typeof c.model === 'string' && /^[a-z0-9.-]{3,80}$/.test(c.model))) err('model');

  // Store
  const store = c.store || {};
  let hosts = [];
  try {
    const o = new URL(store.origin);
    if (o.protocol !== 'https:' || o.pathname !== '/' || o.search || o.hash) err('store.origin');
    hosts = [o.hostname.toLowerCase()];
  } catch { err('store.origin'); }
  if (store.allowedLinkHosts != null) {
    if (!Array.isArray(store.allowedLinkHosts) || !store.allowedLinkHosts.every((h) => typeof h === 'string' && /^[a-z0-9.-]{3,253}$/.test(h))) err('store.allowedLinkHosts');
    else hosts = hosts.concat(store.allowedLinkHosts.map((h) => h.toLowerCase()));
  }

  // Rules
  const rules = c.rules || {};
  if (!Number.isInteger(rules.bulkMinimum) || rules.bulkMinimum < 1) err('rules.bulkMinimum');
  // Customizations that need the customer's mockup approval before processing starts.
  if (rules.approvalCustomizations != null && !(Array.isArray(rules.approvalCustomizations) && rules.approvalCustomizations.every((k) => CUSTOMIZATIONS.includes(k)))) err('rules.approvalCustomizations');

  // Writing
  const w = c.writing || {};
  if (!isStr(w.system, 30000)) err('writing.system');
  if (!Array.isArray(w.bannedPhrases) || !w.bannedPhrases.every((p) => isStr(p, 100))) err('writing.bannedPhrases');
  const wt = w.wordTargets || {};
  // intro and followup are required; mockup and ordering optionally override followup.
  for (const k of ['intro', 'followup', 'mockup', 'ordering']) {
    const r = wt[k];
    if (r == null && (k === 'mockup' || k === 'ordering')) continue;
    if (!Array.isArray(r) || r.length !== 2 || !r.every(Number.isInteger) || r[0] < 1 || r[0] > r[1] || r[1] > 400) err(`writing.wordTargets.${k}`);
  }

  // Stages
  const st = c.stages || {};
  for (const s of STAGES) {
    if (!st[s] || !isStr(st[s].instructions)) err(`stages.${s}.instructions`);
    if (!st[s] || !isStr(st[s].interval, 120)) err(`stages.${s}.interval`);
  }
  if (st.mockup && !isStr(st.mockup.noImageOffer)) err('stages.mockup.noImageOffer');
  if (st.mockup && !isStr(st.mockup.noImagePlaceholder)) err('stages.mockup.noImagePlaceholder');

  // Categories
  const cats = new Set();
  if (!Array.isArray(c.categories) || !c.categories.length) err('categories');
  (c.categories || []).forEach((k, i) => {
    if (!k || !ID.test(k.id || '') || cats.has(k.id)) err(`categories[${i}].id`); else cats.add(k.id);
    if (!k || !isStr(k.label, 80)) err(`categories[${i}].label`);
  });

  // Audiences
  const auds = new Set();
  if (!Array.isArray(c.audiences) || !c.audiences.length) err('audiences');
  (c.audiences || []).forEach((a, i) => {
    const p = `audiences[${i}]`;
    if (!a || typeof a !== 'object') return err(p);
    if (!ID.test(a.id || '') || auds.has(a.id)) err(`${p}.id`); else auds.add(a.id);
    if (!isStr(a.label, 80)) err(`${p}.label`);
    if (!ORDER_TYPES.includes(a.orderType)) err(`${p}.orderType`);
    if (!Array.isArray(a.categories) || !a.categories.length || !a.categories.every((x) => cats.has(x))) err(`${p}.categories`);
    if (!Array.isArray(a.occasions) || !a.occasions.length) err(`${p}.occasions`);
    const occ = new Set();
    (a.occasions || []).forEach((o, j) => {
      if (!o || !ID.test(o.id || '') || o.id === 'other' || occ.has(o.id)) err(`${p}.occasions[${j}].id`); else occ.add(o.id);
      if (!o || !isStr(o.label, 80)) err(`${p}.occasions[${j}].label`);
    });
    if (!isStr(a.instructions)) err(`${p}.instructions`);
    if (a.orderingInstructions != null && !isStr(a.orderingInstructions)) err(`${p}.orderingInstructions`);
    if (a.staffNote != null && !isStr(a.staffNote, 500)) err(`${p}.staffNote`);
    if (a.confirmations != null) {
      if (!Array.isArray(a.confirmations)) err(`${p}.confirmations`);
      else a.confirmations.forEach((k, j) => { if (!k || !ID.test(k.id || '') || !isStr(k.label, 300)) err(`${p}.confirmations[${j}]`); });
    }
  });

  // Gifts
  const gifts = new Set();
  if (!Array.isArray(c.gifts) || !c.gifts.length) err('gifts');
  (c.gifts || []).forEach((g, i) => {
    const p = `gifts[${i}]`;
    if (!g || typeof g !== 'object') return err(p);
    if (!ID.test(g.id || '') || gifts.has(g.id)) err(`${p}.id`); else gifts.add(g.id);
    if (!g.shopify || !HANDLE.test(g.shopify.handle || '')) err(`${p}.shopify.handle`);
    if (!g.shopify || !(Number.isSafeInteger(g.shopify.productId) && g.shopify.productId > 0)) err(`${p}.shopify.productId`);
    if (g.label != null && !isStr(g.label, 120)) err(`${p}.label`);
    if (!cats.has(g.category)) err(`${p}.category`);
    if (!isBool(g.bulkEligible)) err(`${p}.bulkEligible`);
    if (!isBool(g.individualEligible)) err(`${p}.individualEligible`);
    if (g.bulkEligible !== true && g.individualEligible !== true) err(`${p}.eligibility`);
    if (g.bulkEligible) {
      if (!Number.isInteger(g.minQuantity) || g.minQuantity < (Number.isInteger(rules.bulkMinimum) ? rules.bulkMinimum : 1)) err(`${p}.minQuantity`);
    } else if (g.minQuantity != null) err(`${p}.minQuantity`);
    if (g.orderUrl != null) {
      // A string applies to every order type the gift supports; an object sets one link per order type.
      const o = g.orderUrl;
      if (typeof o === 'string') { if (!linkOk(o, hosts)) err(`${p}.orderUrl`); }
      else if (!o || typeof o !== 'object' || Array.isArray(o) || !Object.keys(o).length) err(`${p}.orderUrl`);
      else for (const [t, u] of Object.entries(o)) {
        const on = t === 'bulk' ? g.bulkEligible : t === 'individual' ? g.individualEligible : false;
        if (!on || !linkOk(u, hosts)) err(`${p}.orderUrl.${t}`);
      }
    }
    if (g.imageCount != null && !(Number.isInteger(g.imageCount) && g.imageCount >= 0 && g.imageCount <= 6)) err(`${p}.imageCount`);
    for (const [group, keys] of [['customization', CUSTOMIZATIONS], ['delivery', DELIVERY]]) {
      const o = g[group];
      if (!o || typeof o !== 'object') { err(`${p}.${group}`); continue; }
      for (const k of Object.keys(o)) if (!keys.includes(k)) err(`${p}.${group}.${k}`);
      for (const k of keys) {
        const v = o[k];
        if (!v || !isBool(v.bulk) || !isBool(v.individual)) { err(`${p}.${group}.${k}`); continue; }
        if (v.bulk && !g.bulkEligible) err(`${p}.${group}.${k}.bulk`);
        if (v.individual && !g.individualEligible) err(`${p}.${group}.${k}.individual`);
      }
    }
    if (g.individualEligible && !(g.delivery && g.delivery.individualRecipient && g.delivery.individualRecipient.individual)) err(`${p}.delivery.individualRecipient.individual`);
    const steps = g.orderingSteps || {};
    for (const t of ORDER_TYPES) {
      const on = t === 'bulk' ? g.bulkEligible : g.individualEligible;
      const s = steps[t];
      if (on && !(Array.isArray(s) && s.length && s.length <= 8 && s.every((x) => isStr(x, 300)))) err(`${p}.orderingSteps.${t}`);
      if (!on && s != null) err(`${p}.orderingSteps.${t}`);
    }
    const procOk = (x) => x && PROCESSING_TYPES.includes(x.type) && isStr(x.text, 300);
    if (g.processing != null && !procOk(g.processing)) err(`${p}.processing`);
    // Used instead of processing only when a selected customization needs mockup approval.
    if (g.processingWithApproval != null && !procOk(g.processingWithApproval)) err(`${p}.processingWithApproval`);
    if (g.price != null && !(g.price && ((g.price.source === 'shopify' && Object.keys(g.price).length === 1) || (isStr(g.price.text, 80) && Object.keys(g.price).length === 1)))) err(`${p}.price`);
    for (const k of ['claims', 'restrictions']) if (!Array.isArray(g[k]) || !g[k].every((x) => isStr(x, 400))) err(`${p}.${k}`);
    if (!isDate(g.lastChecked)) err(`${p}.lastChecked`);
  });

  return errors;
}

// ---- Loading ---------------------------------------------------------------

let cache = null; // { raw, config, at }
const CACHE_MS = 60 * 1000;

async function readRaw(env, event, deps) {
  if (env.VENDOR_OUTREACH_CONFIG) return env.VENDOR_OUTREACH_CONFIG;
  if (deps.readBlob) return deps.readBlob();
  const blobs = require('@netlify/blobs');
  if (event && event.blobs && blobs.connectLambda) blobs.connectLambda(event);
  // Default (eventual) consistency: in this function style, connectLambda does not
  // provide the endpoint that strong reads need, so a strong read always fails.
  // A configuration update reaches the functions within about a minute.
  const store = blobs.getStore({ name: env.OUTREACH_CONFIG_STORE || 'vendor-outreach' });
  return store.get(env.OUTREACH_CONFIG_KEY || 'config.json', { type: 'text' });
}

// Returns { config } or { error: 'missing' | 'invalid' | 'unavailable', fields? }.
async function loadOutreachConfig(env, event, deps = {}) {
  const now = (deps.now || Date.now)();
  let raw;
  try {
    raw = await readRaw(env, event, deps);
  } catch (e) {
    console.error('outreach config read failed:', (e && e.name) || 'Error');
    return { error: 'unavailable' };
  }
  if (raw == null || raw === '') return { error: 'missing' };
  if (cache && cache.raw === raw && now - cache.at < CACHE_MS) return { config: cache.config };
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return { error: 'invalid', fields: ['(not valid JSON)'] }; }
  const fields = validateConfig(parsed);
  if (fields.length) return { error: 'invalid', fields };
  cache = { raw, config: parsed, at: now };
  return { config: parsed };
}

const CONFIG_ERRORS = {
  missing: 'Outreach configuration is not set up on the server. Ask an admin to add it.',
  invalid: 'Outreach configuration on the server is invalid. Ask an admin to check it.',
  unavailable: 'Outreach configuration could not be read. Try again shortly.',
};

function storeHosts(config) {
  const hosts = [new URL(config.store.origin).hostname.toLowerCase()];
  return hosts.concat((config.store.allowedLinkHosts || []).map((h) => h.toLowerCase()));
}

// Processing wording for the primary gift: the approval version only when a
// selected customization (or a company-specific concept image) needs approval.
function processingFor(config, gift, customizationIds) {
  const needs = (config.rules.approvalCustomizations || []).some((k) => customizationIds.includes(k));
  return (needs && gift.processingWithApproval) || gift.processing || null;
}

// Word target [min, max] for one stage, excluding the signature.
function wordTarget(config, stage) {
  const wt = config.writing.wordTargets;
  return stage === 'intro' ? wt.intro : wt[stage] || wt.followup;
}

function orderUrlFor(gift, orderType) {
  const o = gift.orderUrl;
  if (!o) return null;
  return typeof o === 'string' ? o : o[orderType] || null;
}

function productUrl(config, gift) {
  return `${config.store.origin.replace(/\/$/, '')}/products/${encodeURIComponent(gift.shopify.handle)}`;
}

module.exports = {
  validateConfig, loadOutreachConfig, CONFIG_ERRORS, linkOk, storeHosts, productUrl, orderUrlFor, processingFor, wordTarget,
  ORDER_TYPES, STAGES, CUSTOMIZATIONS, DELIVERY, isDate,
  _resetCache: () => { cache = null; },
};
