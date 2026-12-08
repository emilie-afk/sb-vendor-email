// outreach-output.js — parses and checks the model's structured output before
// it is returned. Shape problems reject the response; content problems become
// per-email warnings the sender sees on the draft.
const { giftFacts } = require('./outreach-view');

const MAX_SUBJECT = 150;
const MAX_BODY = 4000;

class OutputError extends Error {}

function extractJson(text) {
  if (typeof text !== 'string') throw new OutputError('no text');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new OutputError('no json');
  try { return JSON.parse(text.slice(start, end + 1)); } catch { throw new OutputError('bad json'); }
}

// Em dashes are not allowed; replace them deterministically.
function noEmDash(s) {
  return s.replace(/\s*—\s*/g, ', ').replace(/ – /g, ', ').replace(/,\s*,/g, ',');
}

const words = (s) => (s.trim() ? s.trim().split(/\s+/).length : 0);
const MOCKUP_CLAIM = /\b(attach(ed|ing)?|includ(ed|ing)|enclos(ed|ing)|below|here(?:'|’)?s|here is|see the|take a look at the|shown)\b[^.\n]{0,60}\b(mock-?ups?|images?|pictures?|photos?|previews?|concepts?|renderings?)\b|\b(mock-?ups?|images?|pictures?|photos?|previews?)\b[^.\n]{0,30}\b(attached|included|enclosed|below)\b/i;

function allowedLinks(config, catalog, input) {
  const set = new Set();
  for (const g of [input.primary, ...input.alternatives]) {
    const f = giftFacts(config, catalog, g, input.orderType);
    set.add(f.productUrl);
    if (f.orderUrl) set.add(f.orderUrl);
  }
  return set;
}

function checkEmail(e, ctx) {
  const { config, catalog, req, greeting } = ctx;
  const warnings = [];
  const stage = e.stage;
  const body = e.body;
  const lower = body.toLowerCase();

  const wc = words(body);
  const [lo, hi] = stage === 'intro' ? config.writing.wordTargets.intro : config.writing.wordTargets.followup;
  if (wc < Math.floor(lo * 0.8) || wc > Math.ceil(hi * 1.2)) warnings.push(`Length is ${wc} words (target ${lo}-${hi}).`);

  for (const p of config.writing.bannedPhrases) {
    if (lower.includes(p.toLowerCase()) || e.subject.toLowerCase().includes(p.toLowerCase())) warnings.push(`Uses a phrase to avoid: "${p}".`);
  }

  if (!body.startsWith(greeting)) warnings.push('Greeting differs from the expected greeting.');

  const allowed = allowedLinks(config, catalog, req.input);
  const links = body.match(/\bhttps?:\/\/[^\s<>"')\]]+/gi) || [];
  for (const l of links) {
    const clean = l.replace(/[.,;:!?]+$/, '');
    if (!allowed.has(clean)) warnings.push(`Contains a link that is not configured for this gift: ${clean}`);
  }
  if (/\bwww\.[a-z0-9-]+\.[a-z]/i.test(body.replace(/\bhttps?:\/\/\S+/gi, ''))) warnings.push('Contains a web address that is not a configured link.');

  // Prices: only configured prices, or amounts the sender typed as a budget.
  const configured = [req.input.primary, ...req.input.alternatives].map((g) => giftFacts(config, catalog, g, req.input.orderType).price).filter(Boolean).join(' ');
  const budget = req.input.budget ? String(req.input.budget.amount) : '';
  for (const m of body.match(/\$\s?\d[\d,]*(\.\d+)?/g) || []) {
    const n = m.replace(/[$\s,]/g, '');
    if (!configured.replace(/,/g, '').includes(n) && n !== budget && n !== Number(budget).toFixed(2)) warnings.push(`Mentions a price that is not approved: ${m}`);
  }

  const imageCount = req.images[stage].length;
  let needsImage = false;
  if (imageCount === 0 && MOCKUP_CLAIM.test(body)) {
    needsImage = true;
    warnings.push('Mentions an image or mockup, but no image is selected for this email. Select one or regenerate.');
  }
  if (stage === 'mockup' && imageCount === 0 && req.noImageMode === 'placeholder') needsImage = true;

  if (stage === 'ordering') {
    const link = giftFacts(ctx.config, ctx.catalog, req.input.primary, req.input.orderType).orderUrl;
    if (link && !body.includes(link)) warnings.push('The configured ordering link is not in this email.');
  }
  return { warnings, needsImage, wordCount: wc };
}

function signatureBlock(input) {
  if (input.signature) return input.signature;
  return input.senderName || '';
}

function validateOutput(text, ctx) {
  const obj = extractJson(text);
  if (!obj || !Array.isArray(obj.emails)) throw new OutputError('shape');
  const { req } = ctx;
  if (obj.emails.length !== req.stages.length) throw new OutputError('count');
  const sig = signatureBlock(req.input);
  return req.stages.map((stage, i) => {
    const e = obj.emails[i];
    if (!e || typeof e !== 'object' || e.stage !== stage) throw new OutputError('stage');
    if (typeof e.subject !== 'string' || typeof e.body !== 'string') throw new OutputError('fields');
    const subject = noEmDash(e.subject.replace(/\s+/g, ' ').trim());
    const body = noEmDash(e.body.replace(/\r\n?/g, '\n').trim()).replace(/\n{3,}/g, '\n\n');
    if (!subject || subject.length > MAX_SUBJECT || !body || body.length > MAX_BODY) throw new OutputError('length');
    const checked = checkEmail({ stage, subject, body }, ctx);
    return {
      stage, subject,
      body: sig ? `${body}\n\n${sig}` : body,
      wordCount: checked.wordCount,
      needsImage: checked.needsImage,
      warnings: checked.warnings,
    };
  });
}

module.exports = { validateOutput, OutputError, noEmDash, MOCKUP_CLAIM };
