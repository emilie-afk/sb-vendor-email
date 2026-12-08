// core.js — browser logic without DOM access (also loaded by the tests).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OutreachCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var STAGES = ['intro', 'mockup', 'ordering'];
  var MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB per image
  var MAX_IMAGES = 6;
  var MAX_PER_EMAIL = 2;
  var IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

  // File type from the first bytes; the browser-reported type is not trusted alone.
  function sniffImage(b) {
    if (!b || b.length < 12) return null;
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
    if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
    return null;
  }

  // Returns an error message, or null when the file is acceptable.
  function checkImage(file, bytes, count) {
    if (count >= MAX_IMAGES) return 'You can keep up to ' + MAX_IMAGES + ' images. Remove one first.';
    if (!file || !(file.type in IMAGE_TYPES)) return 'Use a JPEG, PNG or WebP image.';
    if (file.size > MAX_IMAGE_BYTES) return 'Images must be 5 MB or smaller.';
    if (file.size === 0) return 'That file is empty.';
    var real = sniffImage(bytes);
    if (!real || real !== file.type) return 'That file is not a valid JPEG, PNG or WebP image.';
    return null;
  }

  function audiencesFor(view, orderType) {
    return view.audiences.filter(function (a) { return a.orderType === orderType; });
  }

  function giftsFor(view, orderType, audienceId) {
    var a = view.audiences.find(function (x) { return x.id === audienceId; });
    if (!a || a.orderType !== orderType) return [];
    return view.gifts.filter(function (g) {
      return (orderType === 'bulk' ? g.bulkEligible : g.individualEligible) && a.categories.indexOf(g.category) >= 0;
    });
  }

  function capabilityIds(gift, group, orderType) {
    if (!gift) return [];
    return gift[group].filter(function (c) { return c[orderType]; }).map(function (c) { return c.id; });
  }

  // Drops selections that the current order type / audience / gift no longer
  // support. Returns { form, giftChanged } where giftChanged means generated
  // copy would now be misleading. Unrelated entries are kept.
  function reconcile(view, prev, next) {
    var f = Object.assign({}, next);
    var auds = audiencesFor(view, f.orderType).map(function (a) { return a.id; });
    if (auds.indexOf(f.audienceId) < 0) f.audienceId = '';
    var aud = view.audiences.find(function (a) { return a.id === f.audienceId; });
    if (!aud || (f.occasionId !== 'other' && !aud.occasions.some(function (o) { return o.id === f.occasionId; }))) f.occasionId = '';
    if (f.occasionId !== 'other') f.otherOccasion = '';
    var conf = aud ? aud.confirmations.map(function (c) { return c.id; }) : [];
    f.confirmations = (f.confirmations || []).filter(function (c) { return conf.indexOf(c) >= 0; });
    var ok = giftsFor(view, f.orderType, f.audienceId).map(function (g) { return g.id; });
    if (ok.indexOf(f.primaryGiftId) < 0) f.primaryGiftId = '';
    f.alternativeGiftIds = (f.alternativeGiftIds || []).filter(function (id) { return id !== f.primaryGiftId && ok.indexOf(id) >= 0; }).slice(0, 2);
    var primary = view.gifts.find(function (g) { return g.id === f.primaryGiftId; });
    var custom = capabilityIds(primary, 'customization', f.orderType);
    f.customizationIds = (f.customizationIds || []).filter(function (c) { return custom.indexOf(c) >= 0; });
    if (!f.customizationIds.length) f.customizationDetails = '';
    if (capabilityIds(primary, 'delivery', f.orderType).indexOf(f.deliveryId) < 0) f.deliveryId = '';
    if (f.orderType !== 'bulk') f.quantity = '';
    if (f.orderType !== 'individual') f.frequency = '';
    var giftChanged = prev.orderType !== f.orderType || prev.audienceId !== f.audienceId ||
      prev.primaryGiftId !== f.primaryGiftId || (prev.alternativeGiftIds || []).join() !== f.alternativeGiftIds.join() ||
      (prev.customizationIds || []).join() !== f.customizationIds.join() || prev.deliveryId !== f.deliveryId;
    return { form: f, giftChanged: giftChanged };
  }

  // Replaces one regenerated email and leaves the others (and their edits) as they are.
  function mergeDraft(drafts, email) {
    var out = {};
    STAGES.forEach(function (s) { out[s] = drafts[s] ? Object.assign({}, drafts[s]) : null; });
    out[email.stage] = { subject: email.subject, body: email.body, warnings: email.warnings || [], needsImage: Boolean(email.needsImage), wordCount: email.wordCount, edited: false };
    return out;
  }

  function imageMeta(img) {
    var m = { kind: img.kind, caption: img.caption || '', alt: img.alt || '' };
    if (img.kind === 'company') m.customizationId = img.customizationId || '';
    return m;
  }

  function imagesPayload(images, selection) {
    var out = {};
    STAGES.forEach(function (s) {
      out[s] = (selection[s] || []).map(function (id) { return images.find(function (i) { return i.id === id; }); }).filter(Boolean).map(imageMeta);
    });
    return out;
  }

  function fileName(img, index) {
    var kind = img.kind === 'company' ? 'company-concept' : 'generic-example';
    return 'mockup-' + (index + 1) + '-' + kind + '.' + (IMAGE_TYPES[img.type] || 'img');
  }

  function attachmentNote(images, ids) {
    if (!ids || !ids.length) return 'Images: none selected for this email.';
    return 'Attach separately (not included when copying text): ' + ids.map(function (id) {
      var i = images.findIndex(function (x) { return x.id === id; });
      var img = images[i];
      return fileName(img, i) + (img.kind === 'company' ? ' (company-specific concept, preview subject to approval)' : ' (generic example)');
    }).join('; ');
  }

  function sequenceText(view, drafts, images, selection, orderUrl) {
    var parts = [];
    view.stages.forEach(function (st, i) {
      var d = drafts[st.id];
      if (!d) return;
      var lines = ['Email ' + (i + 1) + ' of 3: ' + st.label + ' (' + st.interval + ')'];
      if (d.needsImage) lines.push('NEEDS A MOCKUP IMAGE BEFORE SENDING');
      lines.push('Subject: ' + d.subject, '', d.body, '', attachmentNote(images, selection[st.id]));
      if (st.id === 'ordering' && orderUrl) lines.push('Ordering link: ' + orderUrl);
      parts.push(lines.join('\n'));
    });
    return parts.join('\n\n----------\n\n');
  }

  return {
    STAGES: STAGES, MAX_IMAGE_BYTES: MAX_IMAGE_BYTES, MAX_IMAGES: MAX_IMAGES, MAX_PER_EMAIL: MAX_PER_EMAIL, IMAGE_TYPES: IMAGE_TYPES,
    sniffImage: sniffImage, checkImage: checkImage, audiencesFor: audiencesFor, giftsFor: giftsFor, capabilityIds: capabilityIds,
    reconcile: reconcile, mergeDraft: mergeDraft, imagesPayload: imagesPayload, fileName: fileName, attachmentNote: attachmentNote,
    sequenceText: sequenceText,
  };
});
