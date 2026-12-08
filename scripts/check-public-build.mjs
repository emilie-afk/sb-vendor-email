// Checks the published folder (public/) before a deploy:
//   - only .html, .css and .js files are published (no JSON, no data files);
//   - no environment variable names that hold private configuration appear with values;
//   - with --config <file> (a private configuration kept outside the repo), no
//     sentence-length fragment of it appears in any published file.
// Prints counts only, never configuration text.
//
//   node scripts/check-public-build.mjs [--config /path/outside/repo/outreach-config.json] [--guide /path/outside/repo/style-guide.json]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const args = process.argv.slice(2);
const files = [];
(function walk(d) { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? walk(p) : files.push(p); } })(root);

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); if (!ok) failed++; };

const bad = files.filter((f) => !['.html', '.css', '.js'].includes(extname(f)));
check('only .html/.css/.js files published', bad.length === 0, `${files.length} file(s)${bad.length ? `, ${bad.length} unexpected` : ''}`);
const text = files.filter((f) => !bad.includes(f)).map((f) => readFileSync(f, 'utf8')).join('\n');
check('no private variable assignments', !/(VENDOR_OUTREACH_CONFIG|VENDOR_REPLY_GUIDE|ANTHROPIC_API_KEY|TOOL_PASSWORD)\s*[:=]/.test(text));
check('no API keys', !/sk-ant-[A-Za-z0-9_-]{10,}/.test(text));

const strings = (o) => (typeof o === 'string' ? [o] : o && typeof o === 'object' ? Object.values(o).flatMap(strings) : []);
for (const flag of ['--config', '--guide']) {
  const i = args.indexOf(flag);
  if (i < 0) continue;
  const cfg = JSON.parse(readFileSync(args[i + 1], 'utf8'));
  // Labels shown to signed-in staff arrive through the API, so they may legitimately be short UI words;
  // longer fragments (instructions, rules, claims) must never be in published files.
  const needles = [...new Set(strings(cfg).flatMap((s) => s.split(/\n|(?<=[.!?])\s+/)).map((x) => x.replace(/\{\{\w+\}\}/g, '').trim()).filter((x) => x.length >= 30))];
  const hits = needles.filter((n) => text.includes(n)).length;
  check(`no ${flag.slice(2)} text in published files`, hits === 0, `${needles.length} fragments checked, ${hits} found`);
}
console.log(failed ? `${failed} check(s) failed` : 'All checks passed');
process.exit(failed ? 1 : 0);
