// Local preview with FICTIONAL data and mocked services (no model or storefront calls).
//   node scripts/dev-server.mjs [port]     → http://localhost:8888, password "dev"
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const example = readFileSync(join(root, 'docs/outreach-config.example.json'), 'utf8');
const env = { TOOL_PASSWORD: 'dev', ANTHROPIC_API_KEY: 'dev-not-real', VENDOR_OUTREACH_CONFIG: example, VENDOR_REPLY_GUIDE: readFileSync(join(root, 'docs/style-guide.example.json'), 'utf8') };
const toml = readFileSync(join(root, 'netlify.toml'), 'utf8');
const csp = /Content-Security-Policy = "([^"]+)"/.exec(toml)[1];

const shop = async (url) => {
  const h = /\/products\/(.+)\.js$/.exec(url)[1];
  const p = { 'example-speckled-mug': ['Speckled Mug', 1500], 'example-cedar-candle': ['Cedar Candle', 2400], 'example-glaze-kit': ['Glaze Kit', 3000], 'example-mini-mug': ['Mini Mug', 900] }[h];
  return p ? new Response(JSON.stringify({ id: { 'example-speckled-mug': 1001, 'example-cedar-candle': 1002, 'example-glaze-kit': 1003, 'example-mini-mug': 1004 }[h], title: p[0], price: p[1], price_min: p[1], available: true, images: [] })) : new Response('', { status: 404 });
};
const model = async (_u, init) => {
  const user = JSON.parse(init.body).messages[0].content;
  const stages = /in order: ([a-z, ]+)\./.exec(user)[1].split(', ');
  const greet = /exactly this greeting line: (.+)/.exec(user)[1];
  const text = {
    intro: 'Your club starts a new season soon, and a small keepsake can make the first meeting feel special.\n\nOur speckled mugs can carry a short line of text or your club logo, and we ship the full order to one address. A cedar candle is another option if you would like something lighter.\n\nWould it help if I put together a quote? If you share a rough quantity and the date you need them, I can check timing.',
    mockup: 'Following up on the mug idea for your season start.\n\nI can prepare a simple mockup showing your club name on the mug so you can see how it would look. Would you like me to do that?',
    ordering: 'One last note on how ordering works, in case it is useful.\n\n1. Choose the mug and quantity\n2. Send the approved text or logo\n3. Share one delivery address\n4. Confirm the quote\n\nYou can start here: https://shop.example.com/pages/example-quotes',
  };
  await new Promise((r) => setTimeout(r, 400));
  return new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ emails: stages.map((s) => ({ stage: s, subject: { intro: 'Mugs for your season start', mockup: 'A quick mockup for your club', ordering: 'How ordering works' }[s], body: `${greet}\n\n${text[s]}` })) }) }] }));
};
const fns = {
  'generate-reply': require('../netlify/functions/generate-reply.js').createHandler({ env, fetch: async () => new Response(JSON.stringify({ content: [{ text: 'Thanks for the update. (fictional reply)' }] })) }),
  'outreach-config': require('../netlify/functions/outreach-config.js').createHandler({ env, shopifyFetch: shop }),
  'generate-outreach': require('../netlify/functions/generate-outreach.js').createHandler({ env, fetch: model, shopifyFetch: shop }),
};
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
http.createServer(async (req, res) => {
  const fn = /^\/\.netlify\/functions\/([\w-]+)$/.exec(req.url);
  if (fn && fns[fn[1]]) {
    let body = ''; for await (const c of req) body += c;
    const r = await fns[fn[1]]({ httpMethod: req.method, body });
    res.writeHead(r.statusCode, r.headers || {}); return res.end(r.body);
  }
  const p = join(root, 'public', req.url === '/' ? 'index.html' : req.url.split('?')[0]);
  if (!p.startsWith(join(root, 'public')) || !existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': types[extname(p)] || 'application/octet-stream', 'Content-Security-Policy': csp });
  res.end(readFileSync(p));
}).listen(Number(process.argv[2]) || 8888, () => console.log('Dev preview (fictional data): http://localhost:' + (Number(process.argv[2]) || 8888) + '  password: dev'));
