// Preview check — run against a Netlify deploy preview (or production) after the
// private configuration is in place. Makes NO paid model call.
//
//   PREVIEW_PASSWORD='<the tool password>' node scripts/preview-check.mjs https://deploy-preview-N--<site>.netlify.app [--guide /path/outside/repo/guide.json] [--outreach-config /path/outside/repo/outreach-config.json]
//
// Checks: unauthenticated requests are refused; sign-in works; the function can
// read the private style guide (a deliberately incomplete request answers 400,
// while 503 means the guide is missing or unreadable); with --guide, the
// published page and its same-origin scripts contain no fragment of the real guide
// (only counts are printed).
import { readFileSync } from 'node:fs';

const base = (process.argv[2] || '').replace(/\/+$/, '');
const gi = process.argv.indexOf('--guide');
const guideFile = gi > 0 ? process.argv[gi + 1] : null;
const oi = process.argv.indexOf('--outreach-config');
const outreachFile = oi > 0 ? process.argv[oi + 1] : null;
const password = process.env.PREVIEW_PASSWORD || '';
if (!/^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)[:/])/.test(base + '/') || !password) {
  console.error('Usage: PREVIEW_PASSWORD=... node scripts/preview-check.mjs https://<preview-url> [--guide file]');
  process.exit(2);
}
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); if (!ok) failed++; };
const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, ...headers }, body: JSON.stringify(body), redirect: 'manual' });
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];

async function scanPublished(guideFile, label) {
  if (!guideFile) return;
  const strings = (o) => (typeof o === 'string' ? [o] : o && typeof o === 'object' ? Object.values(o).flatMap(strings) : []);
  const needles = [...new Set(strings(JSON.parse(readFileSync(guideFile, 'utf8'))).flatMap((s) => s.split(/\n|(?<=[.!?])\s+/)).map((x) => x.replace(/\{\{\w+\}\}/g, '').trim()).filter((x) => x.length >= 30))];
  const html = await (await fetch(base + '/')).text();
  const srcs = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => new URL(m[1], base + '/')).filter((u) => u.origin === new URL(base).origin);
  let text = html;
  for (const u of srcs) text += await (await fetch(u)).text();
  const hits = needles.filter((n) => text.includes(n)).length;
  check(`published page holds no ${label} text`, hits === 0, `${needles.length} fragments checked, ${hits} found, ${1 + srcs.length} file(s)`);
}

const fn = '/.netlify/functions/generate-reply';
let r = await post(fn, { email: 'x' });
check('unauthenticated request refused', r.status === 401, `status ${r.status}`);
r = await post(fn, { password, authOnly: true });
check('sign-in check works', r.status === 200, `status ${r.status}`);
r = await post(fn, { password, email: '' });          // stops before the model
check('private guide readable (VENDOR_REPLY_GUIDE)', r.status === 400, r.status === 503 ? 'guide missing, invalid or too large for the environment (503)' : `status ${r.status}`);
await scanPublished(guideFile, 'guide');
await scanPublished(outreachFile, 'outreach configuration');

// Outreach endpoints: refused without the password; with it, the private configuration loads.
for (const name of ['outreach-config', 'generate-outreach']) {
  r = await post('/.netlify/functions/' + name, { mode: 'sequence' });
  check(`${name}: unauthenticated request refused`, r.status === 401, `status ${r.status}`);
  check(`${name}: private response not cacheable`, (r.headers.get('cache-control') || '').includes('no-store'));
}
r = await post('/.netlify/functions/outreach-config', { password });
const view = r.status === 200 ? await r.json() : null;
check('outreach configuration readable', r.status === 200, view ? `${view.audiences.length} audiences, ${view.gifts.length} gifts, storefront ${view.catalog.stale ? 'stale' : 'fresh'}` : `status ${r.status}`);
r = await post('/.netlify/functions/generate-outreach', { password, mode: 'sequence', form: {} });   // stops before the model
check('outreach request validation runs before any model call', r.status === 400, `status ${r.status}`);

console.log(failed ? `${failed} check(s) failed` : 'All checks passed');
process.exit(failed ? 1 : 0);
