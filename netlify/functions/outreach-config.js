// outreach-config — returns the options the signed-in Outreach tab needs:
// audiences, occasions, approved gifts and their public product details.
// Prompts, audience instructions and gift restrictions are never returned.
const { json, passwordOk, readJsonPost, unauthorized, withDeadline, DeadlineError, tooSlow } = require('../lib/http');
const { loadOutreachConfig, CONFIG_ERRORS } = require('../lib/outreach-config');
const { getCatalog } = require('../lib/shopify-catalog');
const { publicView } = require('../lib/outreach-view');

function createHandler(deps = {}) {
  const env = deps.env || process.env;
  const shopFetch = deps.shopifyFetch || fetch;
  const load = deps.loadConfig || ((e, ev) => loadOutreachConfig(e, ev));
  return async (event) => {
    const { body, response } = readJsonPost(event);
    if (response) return response;
    // Password first: nothing is loaded for unauthenticated requests.
    if (!passwordOk(env, body.password)) return unauthorized();

    // Bounded so the whole request fits Netlify's default 10 s: 3 s for configuration, 6 s for the storefront.
    let loaded;
    try {
      loaded = await withDeadline(load(env, event), 3000);
    } catch (e) {
      if (e instanceof DeadlineError) { console.error('outreach config load: timeout'); return tooSlow(); }
      console.error('outreach config load failed:', (e && e.name) || 'Error');
      loaded = { error: 'unavailable' };
    }
    if (!loaded || !loaded.config) {
      const kind = (loaded && loaded.error) || 'missing';
      return json(kind === 'unavailable' ? 503 : 500, { error: CONFIG_ERRORS[kind] || CONFIG_ERRORS.invalid, code: 'config_' + kind, fields: kind === 'invalid' ? loaded.fields : undefined });
    }
    let catalog = null;
    try {
      catalog = await getCatalog(loaded.config, { fetchImpl: shopFetch, force: body.refresh === true, budgetMs: 6000 });
    } catch (e) {
      console.error('catalog failed:', (e && e.name) || 'Error');
    }
    return json(200, publicView(loaded.config, catalog));
  };
}

exports.handler = createHandler();
exports.createHandler = createHandler;
