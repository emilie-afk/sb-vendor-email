// outreach-request.js — validates a generation request against the private
// configuration. The browser sends stable IDs only; every capability flag is
// looked up here, never taken from the request.
const { STAGES, CUSTOMIZATIONS, DELIVERY, isDate } = require('./outreach-config');

const LIMITS = {
  companyName: 120, contactFirstName: 60, contactTitle: 100, companyWebsite: 300, reason: 600,
  frequency: 200, otherOccasion: 100, customizationDetails: 500, additionalPoints: 1000,
  senderName: 80, signature: 400, caption: 200, alt: 200, draftSubject: 200, draftBody: 5000,
};
const MAX_QUANTITY = 100000;
const MAX_BUDGET = 1000000;

class RequestError extends Error {}
const fail = (msg) => { throw new RequestError(msg); };

function text(v, key, { required = false } = {}) {
  if (v == null || v === '') { if (required) fail(`${label(key)} is required.`); return ''; }
  if (typeof v !== 'string') fail(`${label(key)} is invalid.`);
  const t = v.replace(/\r\n?/g, '\n').trim();
  if (required && !t) fail(`${label(key)} is required.`);
  if (t.length > LIMITS[key]) fail(`${label(key)} is too long (max ${LIMITS[key]} characters).`);
  // Strip control characters except newline and tab.
  return t.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

function label(key) {
  return ({ companyName: 'Company name', contactFirstName: 'Contact first name', contactTitle: 'Contact title', companyWebsite: 'Company website', reason: 'Reason for contacting', frequency: 'Gifting frequency', otherOccasion: 'Occasion', customizationDetails: 'Customization details', additionalPoints: 'Additional points', senderName: 'Sender name', signature: 'Signature', caption: 'Image caption', alt: 'Image alt text', draftSubject: 'Draft subject', draftBody: 'Draft body' })[key] || key;
}

function idArray(v, name, max) {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > max || !v.every((x) => typeof x === 'string' && /^[a-zA-Z0-9-]{1,64}$/.test(x))) fail(`${name} is invalid.`);
  if (new Set(v).size !== v.length) fail(`${name} has duplicates.`);
  return v;
}

function validateForm(config, form) {
  if (!form || typeof form !== 'object' || Array.isArray(form)) fail('Form is missing.');
  const orderType = form.orderType;
  if (orderType !== 'bulk' && orderType !== 'individual') fail('Choose an order type.');

  const audience = config.audiences.find((a) => a.id === form.audienceId);
  if (!audience) fail('Choose an audience.');
  if (audience.orderType !== orderType) fail('That audience is not available for this order type.');

  let occasion;
  if (form.occasionId === 'other') {
    occasion = { id: 'other', label: text(form.otherOccasion, 'otherOccasion', { required: true }) };
  } else {
    occasion = audience.occasions.find((o) => o.id === form.occasionId);
    if (!occasion) fail('Choose an occasion for this audience.');
  }

  const confirmations = idArray(form.confirmations, 'Confirmations', 10);
  for (const k of audience.confirmations || []) {
    if (!confirmations.includes(k.id)) fail(`Confirm before continuing: ${k.label}`);
  }

  const eligible = (g) => (orderType === 'bulk' ? g.bulkEligible : g.individualEligible) && audience.categories.includes(g.category);
  const primary = config.gifts.find((g) => g.id === form.primaryGiftId);
  if (!primary) fail('Choose a primary gift.');
  if (!eligible(primary)) fail(`${orderType === 'bulk' ? 'Bulk' : 'Individual'} orders cannot use that gift for this audience.`);
  const altIds = idArray(form.alternativeGiftIds, 'Alternative gifts', 2);
  const alternatives = altIds.map((id) => {
    if (id === primary.id) fail('An alternative cannot be the primary gift.');
    const g = config.gifts.find((x) => x.id === id);
    if (!g) fail('Unknown alternative gift.');
    if (!eligible(g)) fail(`${orderType === 'bulk' ? 'Bulk' : 'Individual'} orders cannot use one of the alternative gifts for this audience.`);
    return g;
  });

  let quantity = null;
  if (form.quantity != null && form.quantity !== '') {
    if (orderType !== 'bulk') fail('Quantity applies to bulk orders only.');
    const q = Number(form.quantity);
    if (!Number.isInteger(q) || q < 1 || q > MAX_QUANTITY) fail('Quantity must be a whole number.');
    for (const g of [primary, ...alternatives]) {
      if (q < g.minQuantity) fail(`The minimum for one of the selected gifts is ${g.minQuantity} units.`);
    }
    quantity = q;
  }
  const frequency = text(form.frequency, 'frequency');
  if (frequency && orderType !== 'individual') fail('Gifting frequency applies to individual gifts only.');

  let budget = null;
  if (form.budgetAmount != null && form.budgetAmount !== '') {
    const n = Number(form.budgetAmount);
    if (!Number.isFinite(n) || n <= 0 || n > MAX_BUDGET || Math.round(n * 100) !== n * 100) fail('Budget must be a positive amount.');
    if (form.budgetBasis !== 'gift-only' && form.budgetBasis !== 'shipping-inclusive') fail('Say whether the budget includes shipping.');
    budget = { amount: n, basis: form.budgetBasis };
  }

  let date = null;
  if (form.date != null && form.date !== '') {
    if (!isDate(form.date)) fail('Date must be a valid date (YYYY-MM-DD).');
    if (form.dateKind !== 'event' && form.dateKind !== 'arrival') fail('Say whether the date is the event date or the required arrival date.');
    const year = Number(form.date.slice(0, 4));
    const thisYear = new Date().getUTCFullYear();
    if (year < thisYear - 1 || year > thisYear + 3) fail('Date is out of range.');
    date = { value: form.date, kind: form.dateKind };
  }

  let delivery = null;
  if (form.deliveryId) {
    if (!DELIVERY.includes(form.deliveryId) || !primary.delivery[form.deliveryId][orderType]) fail('That delivery arrangement is not available for the primary gift.');
    delivery = form.deliveryId;
  }

  const customizationIds = idArray(form.customizationIds, 'Customization', CUSTOMIZATIONS.length);
  for (const c of customizationIds) {
    if (!CUSTOMIZATIONS.includes(c) || !primary.customization[c][orderType]) fail('That customization is not available for the primary gift and order type.');
  }
  const customizationDetails = text(form.customizationDetails, 'customizationDetails');
  if (customizationDetails && !customizationIds.length) fail('Choose an approved customization before adding details.');

  let website = text(form.companyWebsite, 'companyWebsite');
  if (website) {
    try {
      const u = new URL(/^https?:\/\//i.test(website) ? website : `https://${website}`);
      if (!/^https?:$/.test(u.protocol) || u.username || u.password || !u.hostname.includes('.')) throw new Error();
      website = u.hostname + (u.pathname === '/' ? '' : u.pathname);
    } catch { fail('Company website is not a valid web address.'); }
  }

  return {
    orderType, audience, occasion, primary, alternatives, quantity, frequency, budget, date, delivery,
    customizationIds, customizationDetails, confirmations,
    companyName: text(form.companyName, 'companyName', { required: true }),
    contactFirstName: text(form.contactFirstName, 'contactFirstName'),
    contactTitle: text(form.contactTitle, 'contactTitle'),
    companyWebsite: website,
    reason: text(form.reason, 'reason'),
    additionalPoints: text(form.additionalPoints, 'additionalPoints'),
    senderName: text(form.senderName, 'senderName'),
    signature: text(form.signature, 'signature'),
  };
}

// Image metadata per stage (the images themselves never leave the browser).
function validateImages(images, input) {
  const out = { intro: [], mockup: [], ordering: [] };
  if (images == null) return out;
  if (typeof images !== 'object' || Array.isArray(images)) fail('Images are invalid.');
  for (const k of Object.keys(images)) if (!STAGES.includes(k)) fail('Images are invalid.');
  for (const s of STAGES) {
    const list = images[s] == null ? [] : images[s];
    if (!Array.isArray(list) || list.length > 2) fail('At most two images can be selected per email.');
    out[s] = list.map((im) => {
      if (!im || typeof im !== 'object') fail('Images are invalid.');
      if (im.kind !== 'generic' && im.kind !== 'company') fail('Each image needs a label.');
      const meta = { kind: im.kind, caption: text(im.caption, 'caption'), alt: text(im.alt, 'alt') };
      if (im.kind === 'company') {
        // A company-specific concept must show the primary gift with a customization it supports.
        if (!CUSTOMIZATIONS.includes(im.customizationId) || !input.primary.customization[im.customizationId][input.orderType]) {
          fail('A company-specific concept must use a customization the primary gift supports.');
        }
        meta.customizationId = im.customizationId;
      }
      return meta;
    });
  }
  return out;
}

function validateDrafts(drafts, except) {
  const out = {};
  if (drafts == null) return out;
  if (typeof drafts !== 'object' || Array.isArray(drafts)) fail('Drafts are invalid.');
  for (const [k, d] of Object.entries(drafts)) {
    if (!STAGES.includes(k)) fail('Drafts are invalid.');
    if (k === except || d == null) continue;
    if (typeof d !== 'object') fail('Drafts are invalid.');
    const subject = text(d.subject, 'draftSubject');
    const body = text(d.body, 'draftBody');
    if (subject || body) out[k] = { subject, body };
  }
  return out;
}

function validateRequest(config, body) {
  const mode = body.mode === 'single' ? 'single' : body.mode === 'sequence' ? 'sequence' : fail('Invalid mode.');
  let stage = null;
  if (mode === 'single') {
    if (!STAGES.includes(body.stage)) fail('Choose which email to regenerate.');
    stage = body.stage;
  }
  const input = validateForm(config, body.form);
  const images = validateImages(body.images, input);
  const noImageMode = body.noImageMode == null ? 'offer' : body.noImageMode;
  if (noImageMode !== 'offer' && noImageMode !== 'placeholder') fail('Invalid mockup option.');
  const drafts = mode === 'single' ? validateDrafts(body.drafts, stage) : {};
  return { mode, stage, stages: mode === 'single' ? [stage] : STAGES.slice(), input, images, noImageMode, drafts };
}

module.exports = { validateRequest, RequestError, LIMITS };
