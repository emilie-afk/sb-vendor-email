// outreach.js — the Outreach tab. Everything (form, drafts, images) is kept in
// memory in this tab only. Images never leave the browser.
(function () {
  'use strict';
  var App = window.App;
  var Core = window.OutreachCore;
  var $ = App.$;
  var el = App.el;

  var EMPTY_FORM = {
    orderType: '', audienceId: '', occasionId: '', otherOccasion: '', confirmations: [],
    primaryGiftId: '', alternativeGiftIds: [], customizationIds: [], deliveryId: '',
    companyName: '', contactFirstName: '', contactTitle: '', companyWebsite: '', reason: '',
    quantity: '', frequency: '', budgetAmount: '', budgetBasis: '', date: '', dateKind: '',
    customizationDetails: '', additionalPoints: '', senderName: '', signature: '',
  };
  var TEXT_FIELDS = ['companyName', 'contactFirstName', 'contactTitle', 'companyWebsite', 'reason', 'quantity', 'frequency',
    'budgetAmount', 'budgetBasis', 'date', 'dateKind', 'customizationDetails', 'additionalPoints', 'senderName', 'signature'];

  var S;
  function reset() {
    if (S && S.images) S.images.forEach(function (i) { URL.revokeObjectURL(i.url); });
    S = {
      view: null, loading: false, form: Object.assign({}, EMPTY_FORM),
      drafts: { intro: null, mockup: null, ordering: null },
      images: [], selection: { intro: [], mockup: [], ordering: [] },
      meta: null, busy: false, replaceId: null, nextImageId: 1,
    };
  }
  reset();

  function hasDrafts() { return Core.STAGES.some(function (s) { return S.drafts[s]; }); }
  function anyEdited() { return Core.STAGES.some(function (s) { return S.drafts[s] && S.drafts[s].edited; }); }
  function gift(id) { return S.view && S.view.gifts.find(function (g) { return g.id === id; }); }
  function audience() { return S.view && S.view.audiences.find(function (a) { return a.id === S.form.audienceId; }); }

  // ---- Loading ---------------------------------------------------------------
  App.loadOutreach = function () {
    if (S.view || S.loading) return;
    S.loading = true;
    App.hideError($('outreach-load-error'));
    App.api('outreach-config', {}).then(function (r) {
      if (r.signedOut) return;
      if (!r.ok) return App.showError($('outreach-load-error'), r.data.error || 'Could not load outreach options.');
      App.setOutreachView(r.data);
    }).catch(function () {
      App.showError($('outreach-load-error'), 'Could not load outreach options. Try again.');
    }).then(function () { S.loading = false; });
  };

  App.setOutreachView = function (view) {
    S.view = view;
    $('outreach-form').classList.remove('hidden');
    applyForm(Core.reconcile(view, S.form, S.form).form, false);
  };

  // ---- Form ------------------------------------------------------------------
  function readForm() {
    var f = Object.assign({}, S.form);
    var ot = document.querySelector('input[name="orderType"]:checked');
    f.orderType = ot ? ot.value : '';
    f.audienceId = $('audience-select').value;
    f.occasionId = $('occasion-select').value;
    f.otherOccasion = $('other-occasion').value;
    f.confirmations = Array.prototype.map.call(document.querySelectorAll('#audience-confirmations input:checked'), function (i) { return i.value; });
    f.primaryGiftId = $('primary-gift').value;
    f.alternativeGiftIds = Array.prototype.map.call(document.querySelectorAll('#alt-gifts input:checked'), function (i) { return i.value; });
    f.customizationIds = Array.prototype.map.call(document.querySelectorAll('#custom-list input:checked'), function (i) { return i.value; });
    f.deliveryId = $('f-delivery').value;
    TEXT_FIELDS.forEach(function (k) { f[k] = $('f-' + k).value; });
    return f;
  }

  function options(select, items, placeholder, value) {
    select.replaceChildren(el('option', { value: '', text: placeholder }));
    items.forEach(function (it) { select.appendChild(el('option', { value: it.id, text: it.label })); });
    select.value = value || '';
  }

  // Renders the form from S.form. Structural changes go through reconcile first.
  function applyForm(f, giftChanged) {
    S.form = f;
    var view = S.view;
    document.querySelectorAll('input[name="orderType"]').forEach(function (r) { r.checked = r.value === f.orderType; });

    $('step-audience').disabled = !f.orderType;
    options($('audience-select'), Core.audiencesFor(view, f.orderType || '_'), f.orderType ? 'Choose an audience…' : 'Choose an order type first', f.audienceId);
    var aud = audience();
    $('audience-note').textContent = aud && aud.staffNote ? aud.staffNote : '';
    $('audience-note').classList.toggle('hidden', !(aud && aud.staffNote));
    var conf = $('audience-confirmations');
    conf.replaceChildren();
    (aud ? aud.confirmations : []).forEach(function (c) {
      conf.appendChild(el('label', { className: 'check' }, [el('input', { type: 'checkbox', value: c.id, checked: f.confirmations.indexOf(c.id) >= 0 }), c.label]));
    });

    $('step-occasion').disabled = !aud;
    options($('occasion-select'), aud ? aud.occasions.concat([{ id: 'other', label: 'Other' }]) : [], aud ? 'Choose an occasion…' : 'Choose an audience first', f.occasionId);
    $('other-occasion').classList.toggle('hidden', f.occasionId !== 'other');
    $('other-occasion').value = f.otherOccasion;

    var gifts = Core.giftsFor(view, f.orderType, f.audienceId);
    $('step-gifts').disabled = !aud;
    options($('primary-gift'), gifts.map(function (g) { return { id: g.id, label: g.name }; }), gifts.length ? 'Choose the primary gift…' : 'No approved gifts for this audience', f.primaryGiftId);
    renderPrimarySummary();
    var alts = $('alt-gifts');
    alts.replaceChildren();
    var others = gifts.filter(function (g) { return g.id !== f.primaryGiftId; });
    if (!f.primaryGiftId) alts.appendChild(el('p', { className: 'hint', text: 'Choose a primary gift first.' }));
    else if (!others.length) alts.appendChild(el('p', { className: 'hint', text: 'No other approved gifts for this audience.' }));
    others.forEach(function (g) {
      var on = f.alternativeGiftIds.indexOf(g.id) >= 0;
      alts.appendChild(el('label', { className: 'check' }, [el('input', { type: 'checkbox', value: g.id, checked: on, disabled: !on && f.alternativeGiftIds.length >= 2 }), g.name]));
    });

    var primary = gift(f.primaryGiftId);
    var ready = Boolean(primary);
    ['step-company', 'step-images'].forEach(function (id) { $(id).disabled = !ready; });
    document.querySelectorAll('.bulk-only').forEach(function (n) { n.classList.toggle('hidden', f.orderType !== 'bulk'); });
    document.querySelectorAll('.individual-only').forEach(function (n) { n.classList.toggle('hidden', f.orderType !== 'individual'); });
    if (primary && f.orderType === 'bulk') $('f-quantity').min = String(primary.minQuantity);

    var deliv = primary ? primary.delivery.filter(function (d) { return d[f.orderType]; }) : [];
    options($('f-delivery'), deliv, deliv.length ? 'Not specified' : 'No delivery options configured', f.deliveryId);
    var cl = $('custom-list');
    cl.replaceChildren();
    var custom = primary ? primary.customization.filter(function (c) { return c[f.orderType]; }) : [];
    if (!custom.length) cl.appendChild(el('p', { className: 'hint', text: primary ? 'No customization is approved for this gift and order type.' : 'Choose a primary gift first.' }));
    custom.forEach(function (c) {
      cl.appendChild(el('label', { className: 'check' }, [el('input', { type: 'checkbox', value: c.id, checked: f.customizationIds.indexOf(c.id) >= 0 }), c.label]));
    });
    TEXT_FIELDS.forEach(function (k) { if ($('f-' + k).value !== f[k]) $('f-' + k).value = f[k]; });
    $('f-customizationDetails').disabled = !f.customizationIds.length;

    // Company-specific images must show a customization the gift supports.
    var ok = Core.capabilityIds(primary, 'customization', f.orderType);
    S.images.forEach(function (im) { if (im.kind === 'company' && ok.indexOf(im.customizationId) < 0) im.customizationId = ''; });
    renderImages();

    if (giftChanged && hasDrafts()) clearDrafts();
    $('sequence-btn').disabled = !ready || S.busy;
  }

  function renderPrimarySummary() {
    var box = $('primary-summary');
    var g = gift(S.form.primaryGiftId);
    box.replaceChildren();
    box.classList.toggle('hidden', !g);
    if (!g) return;
    var bits = [];
    if (S.form.orderType === 'bulk') bits.push('Minimum ' + g.minQuantity + ' units');
    if (g.price) bits.push(g.price);
    if (g.processing) bits.push((g.processing.type === 'processing_time' ? 'Processing: ' : 'Delivery: ') + g.processing.text);
    var badges = [];
    if (g.available === false) badges.push(el('span', { className: 'badge amber', text: 'Listed as unavailable' }));
    if (g.idMismatch) badges.push(el('span', { className: 'badge amber', text: 'Product ID mismatch: storefront details hidden' }));
    else if (g.stale) badges.push(el('span', { className: 'badge amber', text: 'Storefront data out of date' }));
    if (g.orderUrls[S.form.orderType]) badges.push(el('span', { className: 'badge green', text: 'Ordering link set' }));
    box.appendChild(g.images[0] ? el('img', { src: g.images[0], alt: '', referrerpolicy: 'no-referrer' }) : el('div'));
    box.appendChild(el('div', {}, [
      el('strong', { text: g.name }),
      el('span', { text: bits.join(' · ') }),
      el('div', {}, badges),
      el('a', { href: g.productUrl, target: '_blank', rel: 'noopener noreferrer', text: 'Product page' }),
    ]));
  }

  function onStructural() {
    if (!S.view) return;
    var prev = S.form;
    var r = Core.reconcile(S.view, prev, readForm());
    if (r.giftChanged && hasDrafts() && anyEdited() && !window.confirm('This change clears the drafts, including your edits. Continue?')) {
      applyForm(prev, false);
      return;
    }
    applyForm(r.form, r.giftChanged);
  }

  function onDetail() {
    S.form = readForm();
    $('f-customizationDetails').disabled = !S.form.customizationIds.length;
    if (hasDrafts()) $('drafts-stale').classList.remove('hidden');
  }

  document.querySelectorAll('input[name="orderType"]').forEach(function (r) { r.addEventListener('change', onStructural); });
  ['audience-select', 'occasion-select', 'primary-gift', 'f-delivery'].forEach(function (id) { $(id).addEventListener('change', onStructural); });
  ['alt-gifts', 'custom-list'].forEach(function (id) { $(id).addEventListener('change', onStructural); });
  $('audience-confirmations').addEventListener('change', function () { S.form = readForm(); });
  $('other-occasion').addEventListener('input', onDetail);
  TEXT_FIELDS.forEach(function (k) { $('f-' + k).addEventListener('input', onDetail); $('f-' + k).addEventListener('change', onDetail); });

  // ---- Images ------------------------------------------------------------------
  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(new Uint8Array(fr.result)); };
      fr.onerror = function () { reject(new Error('read')); };
      fr.readAsArrayBuffer(file.slice(0, 64));
    });
  }

  function acceptFile(file, replaceId) {
    var errNode = $('image-error');
    App.hideError(errNode);
    if (!file) return;
    readFile(file).then(function (bytes) {
      var err = Core.checkImage(file, bytes, replaceId ? 0 : S.images.length);
      if (err) return App.showError(errNode, err);
      var url = URL.createObjectURL(file);
      if (replaceId) {
        var im = S.images.find(function (i) { return i.id === replaceId; });
        if (!im) { URL.revokeObjectURL(url); return; }
        URL.revokeObjectURL(im.url);
        im.file = file; im.url = url; im.type = file.type;
      } else {
        S.images.push({ id: 'img' + S.nextImageId++, file: file, url: url, type: file.type, kind: 'generic', caption: '', alt: '', customizationId: '' });
      }
      renderImages();
      renderDrafts();
    }).catch(function () { App.showError(errNode, 'Could not read that file.'); });
  }

  $('image-input').addEventListener('change', function (e) { acceptFile(e.target.files[0]); e.target.value = ''; });
  $('image-replace').addEventListener('change', function (e) { acceptFile(e.target.files[0], S.replaceId); S.replaceId = null; e.target.value = ''; });

  function removeImage(id) {
    var im = S.images.find(function (i) { return i.id === id; });
    if (!im) return;
    URL.revokeObjectURL(im.url);
    S.images = S.images.filter(function (i) { return i.id !== id; });
    Core.STAGES.forEach(function (s) {
      var before = S.selection[s].length;
      S.selection[s] = S.selection[s].filter(function (x) { return x !== id; });
      if (before !== S.selection[s].length && S.drafts[s]) S.drafts[s].imagesChanged = true;
    });
    renderImages();
    renderDrafts();
  }

  function download(im) {
    var i = S.images.indexOf(im);
    var a = el('a', { href: im.url, download: Core.fileName(im, i) });
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function renderImages() {
    var list = $('image-list');
    list.replaceChildren();
    var primary = gift(S.form.primaryGiftId);
    var custom = primary ? primary.customization.filter(function (c) { return c[S.form.orderType]; }) : [];
    S.images.forEach(function (im, idx) {
      var kind = el('select', { 'aria-label': 'Image label', onchange: function (e) { im.kind = e.target.value; markImagesChanged(im.id); renderImages(); } }, [
        el('option', { value: 'generic', text: 'Generic example' }),
        el('option', { value: 'company', text: 'Company-specific concept' }),
      ]);
      kind.value = im.kind;
      var fields = [
        el('div', { className: 'field' }, [el('label', { text: 'Label' }), kind]),
      ];
      if (im.kind === 'company') {
        var cs = el('select', { 'aria-label': 'Customization shown', onchange: function (e) { im.customizationId = e.target.value; markImagesChanged(im.id); } });
        cs.appendChild(el('option', { value: '', text: custom.length ? 'Choose the customization shown…' : 'No customization approved for this gift' }));
        custom.forEach(function (c) { cs.appendChild(el('option', { value: c.id, text: c.label })); });
        cs.value = im.customizationId;
        fields.push(el('div', { className: 'field' }, [el('label', { text: 'Customization shown' }), cs,
          el('p', { className: 'hint', text: 'Presented as a preview subject to approval. It must show the selected gift and an available customization.' })]));
      }
      fields.push(el('div', { className: 'field' }, [el('label', { text: 'Caption' }), el('input', { type: 'text', maxlength: '200', value: im.caption, oninput: function (e) { im.caption = e.target.value; } })]));
      fields.push(el('div', { className: 'field' }, [el('label', { text: 'Alt text' }), el('input', { type: 'text', maxlength: '200', value: im.alt, oninput: function (e) { im.alt = e.target.value; } })]));
      fields.push(el('div', { className: 'image-actions' }, [
        el('button', { type: 'button', className: 'btn btn-secondary', text: 'Download', onclick: function () { download(im); } }),
        el('button', { type: 'button', className: 'btn btn-secondary', text: 'Replace', onclick: function () { S.replaceId = im.id; $('image-replace').click(); } }),
        el('button', { type: 'button', className: 'btn btn-secondary', text: 'Remove', onclick: function () { removeImage(im.id); } }),
      ]));
      list.appendChild(el('div', { className: 'image-item' }, [
        el('img', { src: im.url, alt: im.alt || ('Mockup ' + (idx + 1)) }),
        el('div', {}, [el('p', { className: 'hint', text: Core.fileName(im, idx) })].concat(fields)),
      ]));
    });
  }

  function markImagesChanged(id) {
    Core.STAGES.forEach(function (s) { if (S.selection[s].indexOf(id) >= 0 && S.drafts[s]) S.drafts[s].imagesChanged = true; });
    renderDrafts();
  }

  // ---- Generation ------------------------------------------------------------
  function payload(extra) {
    var f = readForm();
    S.form = f;
    var form = Object.assign({}, f);
    if (form.occasionId !== 'other') delete form.otherOccasion;
    form.quantity = f.quantity === '' ? null : Number(f.quantity);
    form.budgetAmount = f.budgetAmount === '' ? null : Number(f.budgetAmount);
    if (form.budgetAmount == null) delete form.budgetBasis;
    if (!form.date) delete form.dateKind;
    return Object.assign({
      form: form,
      images: Core.imagesPayload(S.images, S.selection),
      noImageMode: (document.querySelector('input[name="noImageMode"]:checked') || {}).value || 'offer',
    }, extra);
  }

  function setBusy(on, label) {
    S.busy = on;
    $('sequence-btn').disabled = on || !gift(S.form.primaryGiftId);
    $('sequence-btn').textContent = on && label ? label : 'Generate sequence';
    document.querySelectorAll('.regen-btn').forEach(function (b) { b.disabled = on; });
  }

  $('sequence-btn').addEventListener('click', function () {
    if (S.busy) return;
    if (anyEdited() && !window.confirm('Replace all three drafts, including your edits?')) return;
    var err = $('sequence-error');
    App.hideError(err);
    setBusy(true, 'Generating…');
    App.api('generate-outreach', payload({ mode: 'sequence' })).then(function (r) {
      if (r.signedOut) return;
      if (!r.ok) return App.showError(err, r.data.error || 'Something went wrong. Try again.');
      var d = { intro: null, mockup: null, ordering: null };
      r.data.emails.forEach(function (e) { d = Core.mergeDraft(d, e); });
      S.drafts = d;
      S.meta = { orderUrl: r.data.orderUrl, gifts: r.data.gifts, priceStale: r.data.priceStale };
      $('drafts-stale').classList.add('hidden');
      renderDrafts();
      $('drafts').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }).catch(function () { App.showError(err, 'Something went wrong. Try again.'); })
      .then(function () { setBusy(false); });
  });

  function regenerate(stage, errNode) {
    if (S.busy) return;
    var d = S.drafts[stage];
    if (d && d.edited && !window.confirm('Replace your edits to this email?')) return;
    App.hideError(errNode);
    var others = {};
    Core.STAGES.forEach(function (s) { if (s !== stage && S.drafts[s]) others[s] = { subject: S.drafts[s].subject, body: S.drafts[s].body }; });
    setBusy(true);
    App.api('generate-outreach', payload({ mode: 'single', stage: stage, drafts: others })).then(function (r) {
      if (r.signedOut) return;
      if (!r.ok) return App.showError(errNode, r.data.error || 'Something went wrong. Try again.');
      S.drafts = Core.mergeDraft(S.drafts, r.data.emails[0]);
      S.meta = { orderUrl: r.data.orderUrl, gifts: r.data.gifts, priceStale: r.data.priceStale };
      renderDrafts();
    }).catch(function () { App.showError(errNode, 'Something went wrong. Try again.'); })
      .then(function () { setBusy(false); });
  }

  // ---- Drafts ------------------------------------------------------------------
  function clearDrafts() {
    S.drafts = { intro: null, mockup: null, ordering: null };
    S.meta = null;
    renderDrafts();
  }

  function renderDrafts() {
    var cards = $('draft-cards');
    cards.replaceChildren();
    var show = hasDrafts();
    $('drafts').classList.toggle('hidden', !show);
    if (!show) { $('drafts-stale').classList.add('hidden'); return; }
    $('drafts-summary').textContent = S.meta ? 'Gifts: ' + S.meta.gifts.join(', ') + '. Suggested intervals are guidance only; nothing is scheduled.' : '';
    S.view.stages.forEach(function (st, i) {
      var d = S.drafts[st.id];
      if (!d) return;
      var subject = el('input', { type: 'text', value: d.subject, 'aria-label': 'Subject, email ' + (i + 1) });
      var body = el('textarea', { className: 'body', 'aria-label': 'Body, email ' + (i + 1) });
      body.value = d.body; // set as a value: model text is never parsed as HTML
      body.rows = Math.min(30, Math.max(8, d.body.split('\n').length + 3));
      subject.addEventListener('input', function () { d.subject = subject.value; d.edited = true; });
      body.addEventListener('input', function () { d.body = body.value; d.edited = true; });

      var err = el('p', { className: 'error hidden', role: 'alert' });
      var warnItems = (d.warnings || []).slice();
      if (d.imagesChanged) warnItems.push('Image selection changed since this email was written. Regenerate it so the wording matches.');
      var copyS = el('button', { type: 'button', className: 'btn btn-secondary', text: 'Copy subject' });
      copyS.addEventListener('click', function () { App.copy(d.subject, copyS, 'Copy subject'); });
      var copyB = el('button', { type: 'button', className: 'btn btn-secondary', text: 'Copy body' });
      copyB.addEventListener('click', function () { App.copy(d.body, copyB, 'Copy body'); });

      // Image selection for this email (max two).
      var imgs = el('div', { className: 'draft-images' });
      if (!S.images.length) imgs.appendChild(el('p', { className: 'hint', text: st.id === 'mockup' ? 'No images uploaded. Add mockups in step 6 to select them here.' : 'No images uploaded.' }));
      S.images.forEach(function (im, idx) {
        var on = S.selection[st.id].indexOf(im.id) >= 0;
        var box = el('input', { type: 'checkbox', checked: on, disabled: !on && S.selection[st.id].length >= Core.MAX_PER_EMAIL });
        box.addEventListener('change', function () {
          var sel = S.selection[st.id];
          S.selection[st.id] = box.checked ? sel.concat([im.id]).slice(0, Core.MAX_PER_EMAIL) : sel.filter(function (x) { return x !== im.id; });
          d.imagesChanged = true;
          renderDrafts();
        });
        imgs.appendChild(el('label', { className: 'check' }, [box, el('img', { className: 'thumb', src: im.url, alt: '' }),
          Core.fileName(im, idx) + (im.caption ? ' · ' + im.caption : '')]));
      });

      var meta = el('div', { className: 'draft-meta' }, [
        el('div', { text: Core.attachmentNote(S.images, S.selection[st.id]) }),
        d.wordCount ? el('div', { text: d.wordCount + ' words before the signature' }) : null,
      ]);
      if (st.id === 'ordering') {
        meta.appendChild(S.meta && S.meta.orderUrl
          ? el('div', {}, ['Ordering link: ', el('a', { href: S.meta.orderUrl, target: '_blank', rel: 'noopener noreferrer', text: S.meta.orderUrl })])
          : el('div', { text: 'No ordering link is configured for this gift; the email invites a reply instead.' }));
      }
      var regen = el('button', { type: 'button', className: 'btn btn-secondary regen-btn', text: 'Regenerate this email', disabled: S.busy });
      regen.addEventListener('click', function () { regenerate(st.id, err); });

      cards.appendChild(el('article', { className: 'draft-card' + (d.needsImage ? ' needs-image' : '') }, [
        el('div', { className: 'draft-head' }, [el('h2', { text: 'Email ' + (i + 1) + ': ' + st.label }), el('span', { className: 'hint', text: st.interval })]),
        d.needsImage ? el('p', { className: 'warn', text: 'Needs a mockup image before use.' }) : null,
        el('div', { className: 'field' }, [el('label', { text: 'Subject' }), subject]),
        el('div', { className: 'field' }, [el('label', { text: 'Body' }), body]),
        warnItems.length ? el('ul', { className: 'warnings' }, warnItems.map(function (w) { return el('li', { text: w }); })) : null,
        el('p', { className: 'sub-label', text: 'Images for this email (up to two)' }),
        imgs, meta,
        el('div', { className: 'draft-actions' }, [copyS, copyB, regen]),
        err,
      ]));
    });
  }

  $('copy-sequence-btn').addEventListener('click', function () {
    App.copy(Core.sequenceText(S.view, S.drafts, S.images, S.selection, S.meta && S.meta.orderUrl), $('copy-sequence-btn'), 'Copy entire sequence');
  });

  // ---- Sign-out --------------------------------------------------------------
  App.onSignOut.push(function () {
    reset();
    document.querySelectorAll('#outreach-panel input[type="text"], #outreach-panel input[type="number"], #outreach-panel input[type="date"], #outreach-panel textarea').forEach(function (n) { n.value = ''; });
    document.querySelectorAll('input[name="orderType"]').forEach(function (r) { r.checked = false; });
    ['audience-select', 'occasion-select', 'primary-gift', 'f-delivery'].forEach(function (id) { $(id).replaceChildren(); });
    ['audience-confirmations', 'alt-gifts', 'custom-list', 'image-list', 'draft-cards', 'primary-summary'].forEach(function (id) { $(id).replaceChildren(); });
    $('drafts').classList.add('hidden');
    $('outreach-form').classList.add('hidden');
    ['sequence-error', 'image-error', 'outreach-load-error'].forEach(function (id) { App.hideError($(id)); });
  });
  App._outreachState = function () { return S; };
})();
