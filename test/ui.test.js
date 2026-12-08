// Browser behaviour in jsdom with mocked server responses (fictional data only).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const H = require('./helpers');
const catalogMod = require('../netlify/lib/shopify-catalog');
const { publicView } = require('../netlify/lib/outreach-view');

const PUB = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');

async function viewFixture() {
  catalogMod._reset();
  const c = H.config();
  return publicView(c, await catalogMod.getCatalog(c, { fetchImpl: H.shopify().fetch }));
}

// routes: name -> (payload) => [status, body]
function boot(routes) {
  const html = read('index.html').replace(/<script src="[^"]+"><\/script>/g, '');
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://vendor.example.test/' });
  const w = dom.window;
  const calls = [];
  w.fetch = async (url, init) => {
    const name = url.split('/').pop();
    const payload = JSON.parse(init.body);
    calls.push({ name, payload });
    const [status, body] = await routes[name](payload);
    return { status, ok: status >= 200 && status < 300, json: async () => (typeof body === 'string' ? JSON.parse(body) : body) };
  };
  const copied = [];
  Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: async (t) => { copied.push(t); } } });
  const revoked = [];
  w.URL.createObjectURL = (() => { let n = 0; return () => `blob:https://vendor.example.test/${++n}`; })();
  w.URL.revokeObjectURL = (u) => revoked.push(u);
  w.confirm = () => true;
  w.HTMLElement.prototype.scrollIntoView = () => {};
  for (const f of ['js/core.js', 'js/app.js', 'js/outreach.js']) w.eval(read(f));
  return { w, d: w.document, calls, copied, revoked };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle(n = 6) { for (let i = 0; i < n; i++) await tick(); }

async function signIn(env) {
  env.d.getElementById('password-input').value = 'fictional-pass';
  env.d.getElementById('auth-btn').click();
  await settle();
}
const unlocked = (env) => !env.d.getElementById('main-screen').classList.contains('hidden');

test('failed or unexpected sign-in responses never unlock the app', async () => {
  for (const reply of [[401, { error: 'x' }], [500, { error: 'Server not configured' }], [503, {}], [200, {}], [200, { ok: 'yes' }], [404, 'not json']]) {
    const env = boot({ 'generate-reply': async () => reply });
    await signIn(env);
    assert.equal(unlocked(env), false, JSON.stringify(reply));
    assert.equal(env.w.App.password, '');
    assert.equal(env.d.getElementById('auth-error').classList.contains('hidden'), false);
  }
  const env = boot({ 'generate-reply': async () => { throw new Error('offline'); } });
  await signIn(env);
  assert.equal(unlocked(env), false);
  const ok = boot({ 'generate-reply': async () => [200, { ok: true }] });
  await signIn(ok);
  assert.equal(unlocked(ok), true);
  assert.equal(ok.d.getElementById('password-input').value, '', 'password field cleared after sign-in');
});

test('reply tool still works and renders the reply as text', async () => {
  const env = boot({ 'generate-reply': async (p) => (p.authOnly ? [200, { ok: true }] : [200, { reply: '<img src=x onerror=alert(1)> Thanks!' }]) });
  await signIn(env);
  env.d.getElementById('email-input').value = 'Synthetic vendor email';
  env.d.getElementById('generate-btn').click();
  await settle();
  const out = env.d.getElementById('reply-output');
  assert.equal(out.textContent, '<img src=x onerror=alert(1)> Thanks!');
  assert.equal(out.querySelector('img'), null);
  assert.equal(env.calls[1].payload.password, 'fictional-pass');
});

async function outreachReady(extraRoutes = {}) {
  const view = await viewFixture();
  let n = 0;
  const env = boot(Object.assign({
    'generate-reply': async () => [200, { ok: true }],
    'outreach-config': async () => [200, view],
    'generate-outreach': async (p) => {
      n++;
      const stages = p.mode === 'single' ? [p.stage] : ['intro', 'mockup', 'ordering'];
      return [200, { emails: stages.map((s) => ({ stage: s, subject: `<b>${s}</b> v${n}`, body: `Hi there,\n\n<script>alert(1)</script> ${s} v${n}`, warnings: [], needsImage: false, wordCount: 5 })), orderUrl: null, gifts: ['Speckled Mug'] }];
    },
  }, extraRoutes));
  await signIn(env);
  env.d.getElementById('tab-outreach').click();
  await settle();
  return env;
}
function choose(env, id, value) { const s = env.d.getElementById(id); s.value = value; s.dispatchEvent(new env.w.Event('change', { bubbles: true })); }
function radio(env, value) { const r = env.d.querySelector(`input[name="orderType"][value="${value}"]`); r.checked = true; r.dispatchEvent(new env.w.Event('change', { bubbles: true })); }
function fillBulk(env) {
  radio(env, 'bulk');
  choose(env, 'audience-select', 'book-clubs');
  env.d.querySelector('#audience-confirmations input').checked = true;
  env.d.querySelector('#audience-confirmations input').dispatchEvent(new env.w.Event('change', { bubbles: true }));
  choose(env, 'occasion-select', 'season-start');
  choose(env, 'primary-gift', 'speckled-mug');
  const name = env.d.getElementById('f-companyName');
  name.value = 'Fictional Readers Co';
  name.dispatchEvent(new env.w.Event('input'));
}

test('outreach: selection order, individual mode hides bulk-only gifts, drafts render as text', async () => {
  const env = await outreachReady();
  radio(env, 'individual');
  const auds = [...env.d.querySelectorAll('#audience-select option')].map((o) => o.value).filter(Boolean);
  assert.deepEqual(auds, ['bakeries']);
  choose(env, 'audience-select', 'bakeries');
  const gifts = [...env.d.querySelectorAll('#primary-gift option')].map((o) => o.value).filter(Boolean);
  assert.deepEqual(gifts.sort(), ['cedar-candle', 'mini-mug']);

  fillBulk(env);
  env.d.getElementById('sequence-btn').click();
  await settle();
  const req = env.calls.find((c) => c.name === 'generate-outreach').payload;
  assert.equal(req.form.primaryGiftId, 'speckled-mug');
  assert.equal(req.form.audienceId, 'book-clubs');
  const cards = env.d.querySelectorAll('.draft-card');
  assert.equal(cards.length, 3);
  assert.equal(env.d.querySelector('#draft-cards script'), null);
  assert.equal(env.d.querySelector('#draft-cards b'), null);
  assert.equal(cards[0].querySelector('textarea').value, 'Hi there,\n\n<script>alert(1)</script> intro v1');
  assert.equal(cards[0].querySelector('input[type="text"]').value, '<b>intro</b> v1');
});

test('regenerating one email keeps edits to the others; changing the gift clears drafts', async () => {
  const env = await outreachReady();
  fillBulk(env);
  env.d.getElementById('sequence-btn').click();
  await settle();
  const intro = env.d.querySelectorAll('.draft-card textarea')[0];
  intro.value = 'My edited intro';
  intro.dispatchEvent(new env.w.Event('input'));
  env.d.querySelectorAll('.regen-btn')[1].click(); // mockup
  await settle();
  const single = env.calls.filter((c) => c.name === 'generate-outreach').pop().payload;
  assert.equal(single.mode, 'single');
  assert.equal(single.stage, 'mockup');
  assert.equal(single.drafts.intro.body, 'My edited intro');
  const bodies = [...env.d.querySelectorAll('.draft-card textarea')].map((t) => t.value);
  assert.equal(bodies[0], 'My edited intro');
  assert.match(bodies[1], /mockup v2/);
  assert.match(bodies[2], /ordering v1/);

  // Unrelated detail change keeps drafts but marks them out of date.
  const t = env.d.getElementById('f-contactTitle'); t.value = 'Organizer'; t.dispatchEvent(new env.w.Event('input'));
  assert.equal(env.d.querySelectorAll('.draft-card').length, 3);
  assert.equal(env.d.getElementById('drafts-stale').classList.contains('hidden'), false);

  // Declining the confirmation keeps everything.
  env.w.confirm = () => false;
  choose(env, 'primary-gift', 'cedar-candle');
  assert.equal(env.d.querySelectorAll('.draft-card').length, 3);
  assert.equal(env.d.getElementById('primary-gift').value, 'speckled-mug');
  // Accepting clears the misleading drafts but keeps unrelated form entries.
  env.w.confirm = () => true;
  choose(env, 'primary-gift', 'cedar-candle');
  assert.equal(env.d.querySelectorAll('.draft-card').length, 0);
  assert.equal(env.d.getElementById('f-companyName').value, 'Fictional Readers Co');
  assert.equal(env.d.getElementById('f-contactTitle').value, 'Organizer');
  // Switching order type clears the incompatible audience and gift.
  radio(env, 'individual');
  assert.equal(env.d.getElementById('audience-select').value, '');
  assert.equal(env.d.getElementById('primary-gift').value, '');
});

test('images: invalid files rejected; selected images change the request; sign-out clears everything', async () => {
  const env = await outreachReady();
  fillBulk(env);
  const S = env.w.App._outreachState();
  const input = env.d.getElementById('image-input');
  const add = async (bytes, type, name) => {
    const f = new env.w.File([new Uint8Array(bytes)], name, { type });
    Object.defineProperty(input, 'files', { value: [f], configurable: true });
    input.dispatchEvent(new env.w.Event('change'));
    await settle(10);
  };
  await add([...Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')], 'image/svg+xml', 'x.svg');
  assert.match(env.d.getElementById('image-error').textContent, /JPEG, PNG or WebP/);
  await add([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0, 0, 0, 0, 0, 0, 0, 0], 'image/png', 'fake.png');
  assert.match(env.d.getElementById('image-error').textContent, /not a valid/);
  await add([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1, 2], 'image/png', 'mock.png');
  assert.equal(S.images.length, 1);
  assert.equal(env.d.querySelectorAll('#image-list .image-item').length, 1);

  env.d.getElementById('sequence-btn').click();
  await settle();
  let req = env.calls.filter((c) => c.name === 'generate-outreach').pop().payload;
  assert.deepEqual(req.images, { intro: [], mockup: [], ordering: [] });
  // Select the image on the mockup card; image bytes are never sent.
  const box = env.d.querySelectorAll('.draft-card')[1].querySelector('.draft-images input');
  box.checked = true; box.dispatchEvent(new env.w.Event('change'));
  env.d.querySelectorAll('.regen-btn')[1].click();
  await settle();
  req = env.calls.filter((c) => c.name === 'generate-outreach').pop().payload;
  assert.equal(req.images.mockup.length, 1);
  assert.deepEqual(Object.keys(req.images.mockup[0]).sort(), ['alt', 'caption', 'kind']);
  assert.ok(!JSON.stringify(req).includes('blob:'));

  // Copy entire sequence names the attachment separately.
  env.d.getElementById('copy-sequence-btn').click();
  await settle();
  assert.match(env.copied.pop(), /Attach separately \(not included when copying text\): mockup-1-generic-example\.png/);

  env.d.getElementById('signout-btn').click();
  await settle();
  assert.equal(env.w.App.password, '');
  assert.equal(unlocked(env), false);
  const S2 = env.w.App._outreachState();
  assert.equal(S2.images.length, 0);
  assert.equal(S2.drafts.intro, null);
  assert.equal(S2.view, null);
  assert.ok(env.revoked.length >= 1, 'object URLs released');
  assert.equal(env.d.querySelectorAll('.draft-card').length, 0);
  assert.equal(env.d.getElementById('f-companyName').value, '');
});

test('a 401 from any protected call returns to the password screen', async () => {
  const env = await outreachReady({ 'generate-outreach': async () => [401, { error: 'Incorrect password' }] });
  fillBulk(env);
  env.d.getElementById('sequence-btn').click();
  await settle();
  assert.equal(unlocked(env), false);
  assert.equal(env.w.App.password, '');
  assert.match(env.d.getElementById('auth-error').textContent, /Sign in again/);
});

test('no unsafe HTML sinks or browser storage in the page scripts', () => {
  const js = ['js/app.js', 'js/outreach.js', 'js/core.js'].map(read).join('\n');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(js));
  assert.ok(!/localStorage|sessionStorage|indexedDB|document\.cookie/.test(js));
  assert.ok(!/<script>/.test(read('index.html')), 'no inline scripts (CSP)');
});
