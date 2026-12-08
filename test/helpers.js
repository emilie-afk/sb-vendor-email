// Shared fixtures: fictional configuration, fictional storefront and a mocked
// writing service. No real products, prospects or prompts.
const fs = require('node:fs');
const path = require('node:path');

const EXAMPLE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'outreach-config.example.json'), 'utf8'));
const config = () => JSON.parse(JSON.stringify(EXAMPLE));
const ENV = { TOOL_PASSWORD: 'fictional-pass', ANTHROPIC_API_KEY: 'test-key-not-real' };

const PRODUCTS = {
  'example-speckled-mug': { id: 1001, title: 'Speckled Mug', price: 1500, price_min: 1500, price_varies: false, available: true, images: ['//cdn.shopify.com/s/files/example/mug.jpg', '//cdn.shopify.com/s/files/example/mug2.jpg'] },
  'example-cedar-candle': { id: 1002, title: 'Cedar Candle', price: 2400, price_min: 2400, price_varies: true, available: true, images: ['//cdn.shopify.com/s/files/example/candle.jpg'] },
  'example-glaze-kit': { id: 1003, title: 'Glaze Kit Deluxe', price: 3000, price_min: 3000, available: false, images: [] },
  'example-mini-mug': { id: 1004, title: 'Mini Mug', price: 900, price_min: 900, available: true, images: ['//cdn.shopify.com/s/files/example/mini.jpg'] },
};

function shopify({ fail = false, delay = 0, override = {} } = {}) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push(url);
    if (fail) throw new Error('offline');
    if (delay) await new Promise((r, j) => {
      const t = setTimeout(r, delay);
      if (init.signal) init.signal.addEventListener('abort', () => { clearTimeout(t); const e = new Error('aborted'); e.name = 'AbortError'; j(e); });
    });
    const m = /\/products\/([^/]+)\.js$/.exec(url);
    const key = m && decodeURIComponent(m[1]);
    const p = m && (override[key] || PRODUCTS[key]);
    return p ? new Response(JSON.stringify(p), { status: 200 }) : new Response('not found', { status: 404 });
  };
  return { fetch, calls };
}

const LONG = 'We make small batches and can help plan the timing with you so the gifts arrive when you need them. ';

// Mocked model: answers with one email per requested stage, unless `reply` is given.
function model({ status = 200, reply = null, delay = 0, bodies = {} } = {}) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push(init);
    if (delay) await new Promise((r, j) => {
      const t = setTimeout(r, delay);
      init.signal && init.signal.addEventListener('abort', () => { clearTimeout(t); const e = new Error('aborted'); e.name = 'AbortError'; j(e); });
    });
    if (status !== 200) return new Response('{"error":{"message":"echo SYNTHETIC-PROSPECT-MARKER"}}', { status });
    const req = JSON.parse(init.body);
    const user = req.messages[0].content;
    const stages = /in order: ([a-z, ]+)\./.exec(user)[1].split(', ');
    const greet = /exactly this greeting line: (.+)/.exec(user)[1];
    const text = reply != null ? reply : JSON.stringify({
      emails: stages.map((s) => ({ stage: s, subject: `Subject ${s}`, body: bodies[s] || `${greet}\n\n${LONG.repeat(5)}` })),
    });
    return new Response(JSON.stringify({ content: [{ type: 'text', text }], stop_reason: 'end_turn' }), { status: 200 });
  };
  return { fetch, calls };
}

const post = (body) => ({ httpMethod: 'POST', body: JSON.stringify(body) });

function bulkForm(extra = {}) {
  return {
    orderType: 'bulk', audienceId: 'book-clubs', occasionId: 'season-start', confirmations: ['not-a-library'],
    primaryGiftId: 'speckled-mug', alternativeGiftIds: ['cedar-candle'], companyName: 'Fictional Readers Co', ...extra,
  };
}
function individualForm(extra = {}) {
  return { orderType: 'individual', audienceId: 'bakeries', occasionId: 'regular-customer', primaryGiftId: 'cedar-candle', companyName: 'Imaginary Bakery', ...extra };
}

function captureLogs(fn) {
  const logs = []; const o = { error: console.error, log: console.log, warn: console.warn };
  console.error = console.log = console.warn = (...a) => logs.push(a.map(String).join(' '));
  return Promise.resolve().then(fn).finally(() => Object.assign(console, o)).then(() => logs.join('\n'));
}

module.exports = { config, ENV, shopify, model, post, bulkForm, individualForm, captureLogs, PRODUCTS };
