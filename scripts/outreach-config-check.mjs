// Validates a private outreach configuration file kept OUTSIDE the repository
// and prints a summary (counts and field paths only, never text).
//
//   node scripts/outreach-config-check.mjs /path/outside/repo/outreach-config.json
//
// Then store it privately in Netlify Blobs (site-scoped, not served publicly),
// from a machine signed in to the Netlify CLI and linked to this site:
//   netlify blobs:set vendor-outreach config.json --input /path/outside/repo/outreach-config.json
// The functions read it on the next request (cached for up to a minute); no redeploy needed.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { validateConfig } = require('../netlify/lib/outreach-config.js');
const file = process.argv[2];
if (!file) { console.error('Usage: node scripts/outreach-config-check.mjs <outreach-config.json>'); process.exit(2); }
let cfg;
try { cfg = JSON.parse(readFileSync(file, 'utf8')); } catch { console.error('Not valid JSON.'); process.exit(1); }
const errors = validateConfig(cfg);
if (errors.length) { console.error(`Invalid (${errors.length}):\n  ` + errors.join('\n  ')); process.exit(1); }
const by = (t) => cfg.audiences.filter((a) => a.orderType === t).length;
const today = new Date();
const old = cfg.gifts.filter((g) => (today - new Date(g.lastChecked + 'T00:00:00Z')) / 864e5 > 90).length;
console.log(`Valid. ${cfg.audiences.length} audiences (${by('bulk')} bulk, ${by('individual')} individual), ${cfg.gifts.length} gifts ` +
  `(${cfg.gifts.filter((g) => g.bulkEligible).length} bulk-eligible, ${cfg.gifts.filter((g) => g.individualEligible).length} individual-eligible), ` +
  `${cfg.gifts.filter((g) => g.orderUrl).length} with an ordering link, ${Buffer.byteLength(JSON.stringify(cfg))} bytes.`);
if (old) console.log(`Note: ${old} gift(s) last checked more than 90 days ago.`);
