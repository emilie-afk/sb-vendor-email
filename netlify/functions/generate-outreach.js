// generate-outreach — drafts the three-email outreach sequence (or one email of
// it) for manual sending. Nothing is sent, scheduled or stored. Request bodies,
// drafts and prompts are never logged.
const { json, passwordOk, readJsonPost, unauthorized, withDeadline, DeadlineError, tooSlow } = require('../lib/http');
const { loadOutreachConfig, CONFIG_ERRORS } = require('../lib/outreach-config');
const { getCatalog } = require('../lib/shopify-catalog');
const { validateRequest, RequestError } = require('../lib/outreach-request');
const { buildPrompt } = require('../lib/outreach-prompt');
const { validateOutput, OutputError } = require('../lib/outreach-output');
const { callModel, ProviderError } = require('../lib/provider');
const { giftFacts } = require('../lib/outreach-view');

function createHandler(deps = {}) {
  const env = deps.env || process.env;
  const fetchImpl = deps.fetch || fetch;
  const shopFetch = deps.shopifyFetch || fetch;
  const load = deps.loadConfig || ((e, ev) => loadOutreachConfig(e, ev));
  const clock = deps.now || Date.now;
  return async (event) => {
    // One deadline for the whole request (storefront + writing), kept below the
    // platform's function timeout so the retryable error is always returned.
    const started = clock();
    const totalMs = Math.min(Math.max(Number(env.OUTREACH_TIMEOUT_MS) || 24000, 3000), 60000);
    const deadline = started + totalMs;
    const remaining = () => deadline - clock();
    const { body, response } = readJsonPost(event);
    if (response) return response;
    if (!passwordOk(env, body.password)) return unauthorized();

    // Private configuration: at most a quarter of the budget (5 s cap), so a stalled
    // storage read still ends in a retryable error before the overall deadline.
    let loaded;
    try {
      loaded = await withDeadline(load(env, event), Math.min(5000, Math.floor(totalMs / 4), remaining() - 300));
    } catch (e) {
      if (e instanceof DeadlineError) { console.error('outreach config load: timeout'); return tooSlow(); }
      console.error('outreach config load failed:', (e && e.name) || 'Error');
      loaded = { error: 'unavailable' };
    }
    if (!loaded || !loaded.config) {
      const kind = (loaded && loaded.error) || 'missing';
      return json(kind === 'unavailable' ? 503 : 500, { error: CONFIG_ERRORS[kind] || CONFIG_ERRORS.invalid, code: 'config_' + kind });
    }
    const config = loaded.config;

    let req;
    try {
      req = validateRequest(config, body);
    } catch (e) {
      if (e instanceof RequestError) return json(400, { error: e.message });
      throw e;
    }
    if (!env.ANTHROPIC_API_KEY) return json(500, { error: 'Server not configured' });

    // Only the selected gifts, with at most a fifth of the budget (max 4 s). If the
    // storefront is slow, cached data is used and out-of-date prices are left out.
    const giftIds = [req.input.primary.id, ...req.input.alternatives.map((g) => g.id)];
    let catalog = null;
    try {
      catalog = await getCatalog(config, { fetchImpl: shopFetch, giftIds, budgetMs: Math.min(4000, Math.floor(totalMs / 5), Math.max(0, remaining() - 2000)) });
    } catch (e) { console.error('catalog failed:', (e && e.name) || 'Error'); }

    const prompt = buildPrompt(config, catalog, req);
    const modelMs = remaining() - 300;
    if (modelMs < 2000) return json(504, { error: 'The request took too long. Try again.', retryable: true });
    let text;
    try {
      text = await callModel({ env, fetchImpl, model: config.model, system: prompt.system, user: prompt.user, maxTokens: req.mode === 'single' ? 1200 : 3000, timeoutMs: modelMs });
    } catch (e) {
      const kind = e instanceof ProviderError ? e.kind : 'error';
      console.error('generate-outreach provider:', kind, e && e.status ? e.status : '');
      if (kind === 'timeout') return json(504, { error: 'The writing service took too long. Try again.', retryable: true });
      return json(502, { error: 'Failed to generate drafts. Try again.', retryable: true });
    }

    let emails;
    try {
      emails = validateOutput(text, { config, catalog, req, greeting: prompt.greeting });
    } catch (e) {
      console.error('generate-outreach output rejected:', e instanceof OutputError ? e.message : 'Error');
      return json(502, { error: 'The drafts came back in an unexpected format. Try again.', retryable: true });
    }

    const primary = giftFacts(config, catalog, req.input.primary, req.input.orderType);
    return json(200, {
      emails,
      orderUrl: primary.orderUrl,
      gifts: [req.input.primary, ...req.input.alternatives].map((g) => giftFacts(config, catalog, g, req.input.orderType).name),
      priceStale: primary.priceSource === 'storefront' && primary.price == null,
      generatedAt: new Date().toISOString(),
    });
  };
}

exports.handler = createHandler();
exports.createHandler = createHandler;
