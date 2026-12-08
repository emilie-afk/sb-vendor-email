// app.js — sign-in, tabs, the Reply tool and the read-only gift library.
// The password is held in memory only and cleared on sign-out, on a 401, and
// when the page closes. Model output is always rendered as text.
(function () {
  'use strict';

  var App = (window.App = {
    password: '',
    onSignOut: [],
    onSignIn: [],
  });

  var $ = function (id) { return document.getElementById(id); };
  App.$ = $;

  // Small DOM builder: text only, never HTML strings.
  App.el = function (tag, attrs, children) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'text') n.textContent = v;
      else if (k === 'className') n.className = v;
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = Boolean(v);
      else n.setAttribute(k, v === true ? '' : v);
    });
    (children || []).forEach(function (c) { if (c != null) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  };

  function showError(node, msg) { node.textContent = msg; node.classList.remove('hidden'); }
  function hideError(node) { node.classList.add('hidden'); node.textContent = ''; }
  App.showError = showError;
  App.hideError = hideError;

  // POST to a protected function. A 401 signs the user out.
  App.api = function (name, payload) {
    return fetch('/.netlify/functions/' + name, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify(Object.assign({ password: App.password }, payload)),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (res.status === 401) {
          App.signOut('Your session ended. Sign in again.');
          return { ok: false, status: 401, data: { error: 'Signed out.' }, signedOut: true };
        }
        return { ok: res.ok, status: res.status, data: data || {} };
      });
    });
  };

  // ---- Sign-in -------------------------------------------------------------
  var authScreen = $('auth-screen');
  var mainScreen = $('main-screen');
  var passwordInput = $('password-input');
  var authBtn = $('auth-btn');
  var authError = $('auth-error');

  function authenticate() {
    var pw = passwordInput.value;
    if (!pw) return;
    authBtn.disabled = true;
    hideError(authError);
    fetch('/.netlify/functions/generate-reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({ password: pw, authOnly: true }),
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        // Unlock only on a successful response that confirms the password.
        if (res.status === 200 && data && data.ok === true) {
          App.password = pw;
          passwordInput.value = '';
          authScreen.classList.add('hidden');
          mainScreen.classList.remove('hidden');
          showPanel('reply-panel');
          App.onSignIn.forEach(function (f) { f(); });
          $('email-input').focus();
        } else if (res.status === 401) {
          showError(authError, 'Wrong password. Try again.');
          passwordInput.value = '';
          passwordInput.focus();
        } else {
          showError(authError, 'The server is not available or not set up. Try again later.');
        }
      });
    }).catch(function () {
      showError(authError, 'Something went wrong. Try again.');
    }).then(function () { authBtn.disabled = false; });
  }
  authBtn.addEventListener('click', authenticate);
  passwordInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') authenticate(); });

  // Clears password, drafts, images and outputs.
  App.signOut = function (message) {
    App.password = '';
    App.onSignOut.forEach(function (f) { try { f(); } catch (e) { /* keep clearing */ } });
    $('email-input').value = '';
    $('notes-input').value = '';
    $('reply-output').textContent = '';
    $('output-section').classList.add('hidden');
    hideError($('generate-error'));
    $('gift-library').replaceChildren();
    $('catalog-status').textContent = '';
    mainScreen.classList.add('hidden');
    authScreen.classList.remove('hidden');
    if (message) showError(authError, message); else hideError(authError);
    passwordInput.value = '';
    passwordInput.focus();
  };
  $('signout-btn').addEventListener('click', function () { App.signOut(); });
  window.addEventListener('pagehide', function () { if (App.password) App.signOut(); });

  // ---- Tabs ----------------------------------------------------------------
  var panels = ['reply-panel', 'outreach-panel', 'settings-panel'];
  function showPanel(id) {
    panels.forEach(function (p) { $(p).classList.toggle('hidden', p !== id); });
    document.querySelectorAll('.tab').forEach(function (t) {
      var on = t.getAttribute('data-panel') === id;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $('settings-btn').classList.toggle('active', id === 'settings-panel');
    if (id === 'outreach-panel' && App.loadOutreach) App.loadOutreach();
    if (id === 'settings-panel') loadLibrary(false);
  }
  App.showPanel = showPanel;
  document.querySelectorAll('[data-panel]').forEach(function (b) {
    b.addEventListener('click', function () { showPanel(b.getAttribute('data-panel')); });
  });

  // ---- Reply ---------------------------------------------------------------
  var generateBtn = $('generate-btn');
  var generateError = $('generate-error');
  var copyBtn = $('copy-btn');

  generateBtn.addEventListener('click', function () {
    var email = $('email-input').value.trim();
    if (!email) return showError(generateError, 'Paste an email first.');
    hideError(generateError);
    generateBtn.disabled = true;
    generateBtn.textContent = 'Generating...';
    $('output-section').classList.add('hidden');
    App.api('generate-reply', { email: email, notes: $('notes-input').value.trim() }).then(function (r) {
      if (r.signedOut) return;
      if (!r.ok) return showError(generateError, r.data.error || 'Something went wrong. Try again.');
      $('reply-output').textContent = r.data.reply || '';
      $('output-section').classList.remove('hidden');
      copyBtn.textContent = 'Copy';
    }).catch(function () {
      showError(generateError, 'Something went wrong. Try again.');
    }).then(function () {
      generateBtn.disabled = false;
      generateBtn.textContent = 'Generate reply';
    });
  });

  App.copy = function (text, btn, label) {
    if (!text) return;
    navigator.clipboard.writeText(text).then(function () {
      btn.textContent = 'Copied!';
      setTimeout(function () { btn.textContent = label; }, 1800);
    }, function () { btn.textContent = 'Copy failed'; });
  };
  copyBtn.addEventListener('click', function () { App.copy($('reply-output').textContent, copyBtn, 'Copy'); });

  // ---- Settings: read-only gift library -----------------------------------
  var el = App.el;
  function yesNo(v) { return v ? 'Yes' : 'No'; }
  function caps(list, type) {
    var on = list.filter(function (c) { return c[type]; }).map(function (c) { return c.label; });
    return on.length ? on.join(', ') : 'None';
  }

  function renderLibrary(view) {
    var root = $('gift-library');
    root.replaceChildren();
    var c = view.catalog;
    $('catalog-status').textContent = (c.refreshedAt ? 'Storefront data refreshed ' + new Date(c.refreshedAt).toLocaleString() : 'Storefront data not loaded') +
      (c.stale ? '. Some data may be out of date; prices are hidden until refreshed.' : '.') +
      (view.updated ? ' Configuration updated ' + view.updated + '.' : '');
    view.gifts.forEach(function (g) {
      var rows = [
        ['Category', g.categoryLabel],
        ['Bulk', g.bulkEligible ? 'Yes, minimum ' + g.minQuantity : 'No'],
        ['Individual', yesNo(g.individualEligible)],
        ['Customization', 'Bulk: ' + caps(g.customization, 'bulk') + ' · Individual: ' + caps(g.customization, 'individual')],
        ['Delivery', 'Bulk: ' + caps(g.delivery, 'bulk') + ' · Individual: ' + caps(g.delivery, 'individual')],
        ['Processing', g.processing ? g.processing.text + (g.processing.type === 'processing_time' ? ' (processing time, not delivery)' : ' (total delivery time)') : 'Not configured'],
        ['With mockup approval', g.processingWithApproval ? g.processingWithApproval.text + ' (used when a selected customization needs approval)' : 'Same as above'],
        ['Price in emails', g.price || (g.priceSource === 'storefront' ? 'Hidden (storefront data out of date)' : 'Not used')],
        ['Storefront', g.available === true ? 'Listed as available' : g.available === false ? 'Listed as unavailable' : 'Unknown'],
        ['Ordering link', [g.orderUrls.bulk && 'Bulk: ' + g.orderUrls.bulk, g.orderUrls.individual && 'Individual: ' + g.orderUrls.individual].filter(Boolean).join(' · ') || 'None (emails invite a reply)'],
        ['Last checked', g.lastChecked + (g.restrictionCount ? ' · ' + g.restrictionCount + ' restriction(s) applied on the server' : '')],
      ];
      var dl = el('dl');
      rows.forEach(function (r) { dl.appendChild(el('dt', { text: r[0] })); dl.appendChild(el('dd', { text: r[1] })); });
      var steps = el('div');
      ['bulk', 'individual'].forEach(function (t) {
        if (!g.orderingSteps[t]) return;
        steps.appendChild(el('p', { text: (t === 'bulk' ? 'Bulk' : 'Individual') + ' ordering steps', className: 'sub-label' }));
        steps.appendChild(el('ol', {}, g.orderingSteps[t].map(function (s) { return el('li', { text: s }); })));
      });
      if (g.claims.length) {
        steps.appendChild(el('p', { text: 'Approved claims', className: 'sub-label' }));
        steps.appendChild(el('ul', {}, g.claims.map(function (s) { return el('li', { text: s }); })));
      }
      var warn = [];
      if (g.idMismatch) warn.push(el('p', { className: 'warn', text: 'The storefront product at this handle has a different product ID. Check the configuration.' }));
      root.appendChild(el('div', { className: 'gift-card' }, [
        g.images[0] ? el('img', { src: g.images[0], alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : el('div'),
        el('div', {}, [
          el('h3', { text: g.name }),
          el('a', { href: g.productUrl, target: '_blank', rel: 'noopener noreferrer', text: 'Product page' }),
          dl, steps,
        ].concat(warn)),
      ]));
    });
  }

  var libraryLoaded = false;
  function loadLibrary(force) {
    if (libraryLoaded && !force) return;
    var err = $('settings-error');
    hideError(err);
    $('refresh-catalog-btn').disabled = true;
    App.api('outreach-config', { refresh: Boolean(force) }).then(function (r) {
      if (r.signedOut) return;
      if (!r.ok) return showError(err, r.data.error || 'Could not load the gift library.');
      libraryLoaded = true;
      renderLibrary(r.data);
      if (App.setOutreachView) App.setOutreachView(r.data);
    }).catch(function () { showError(err, 'Could not load the gift library.'); })
      .then(function () { $('refresh-catalog-btn').disabled = false; });
  }
  $('refresh-catalog-btn').addEventListener('click', function () { loadLibrary(true); });
  App.onSignOut.push(function () { libraryLoaded = false; });
})();
