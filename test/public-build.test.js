// The published folder holds no configuration, prompts or private text.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

test('public build check passes against the example configurations', () => {
  const root = path.join(__dirname, '..');
  const out = execFileSync(process.execPath, ['scripts/check-public-build.mjs', '--config', 'docs/outreach-config.example.json', '--guide', 'docs/style-guide.example.json'], { cwd: root, encoding: 'utf8' });
  assert.match(out, /All checks passed/);
  const toml = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');
  assert.match(toml, /publish = "public"/);
  assert.match(toml, /Content-Security-Policy = "default-src 'none'; script-src 'self'/);
  const ignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
  assert.match(ignore, /outreach-config\.json/);
});
