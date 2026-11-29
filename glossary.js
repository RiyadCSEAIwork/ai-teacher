/* ============================================================
   AI Teacher — বিজ্ঞানের শব্দকোষ (পদার্থ · রসায়ন · জীববিজ্ঞান)
   - সম্পূর্ণ ফ্রি: কোনো API/টোকেন লাগে না; ডেটা glossary-data.js থেকে আসে
   - নেভিগেশন বারে "শব্দকোষ" বাটন যোগ করে (index.html-এ শুধু ৩টি ট্যাগ লাগে)
   - বাংলা বা ইংরেজিতে খুঁজলেই মেলে; বিষয় অনুযায়ী ফিল্টার; "AI-কে জিজ্ঞাসা করুন" চাপলে প্রশ্ন বক্সে প্রশ্ন বসে (নিজে থেকে পাঠায় না)
   - script.js / পুরনো ফাইল বদলানো হয়নি
   ============================================================ */
(function () {
  'use strict';

  var SUBJ = {
    p: { bn: 'পদার্থবিজ্ঞান', en: 'Physics', ic: '⚛️' },
    c: { bn: 'রসায়ন', en: 'Chemistry', ic: '🧪' },
    b: { bn: 'জীববিজ্ঞান', en: 'Biology', ic: '🌿' }
  };
  var TX = {
    bn: {
      btn: 'শব্দকোষ', title: 'বিজ্ঞানের শব্দকোষ', sub: 'পদার্থ, রসায়ন ও জীববিজ্ঞানের পরিভাষা — বাংলা বা ইংরেজিতে খুঁজুন।',
      ph: 'শব্দ লিখুন, যেমন: ত্বরণ বা enthalpy', all: 'সব', found: function (n) { return n + 'টি শব্দ'; },
      none: 'কোনো শব্দ পাওয়া যায়নি। অন্য বানানে বা ইংরেজিতে খুঁজে দেখুন।', ask: '🤖 AI-কে জিজ্ঞাসা করুন', copy: '📋 কপি', copied: '✓ কপি হয়েছে',
      close: 'বন্ধ করুন', clear: 'মুছুন', q: function (en, bn) { return bn + ' (' + en + ') কী? সহজ ভাষায় বুঝিয়ে দিন।'; }
    },
    en: {
      btn: 'Glossary', title: 'Science Glossary', sub: 'Physics, Chemistry and Biology terms — search in Bangla or English.',
      ph: 'Type a word, e.g. ত্বরণ or enthalpy', all: 'All', found: function (n) { return n + ' terms'; },
      none: 'No term found. Try another spelling or language.', ask: '🤖 Ask AI Teacher', copy: '📋 Copy', copied: '✓ Copied',
      close: 'Close', clear: 'Clear', q: function (en, bn) { return 'What is ' + en + ' (' + bn + ')? Explain in simple words.'; }
    }
  };
  function lang() { try { return currentLanguage === 'en' ? 'en' : 'bn'; } catch (e) { return 'bn'; } }
  function T() { return TX[lang()]; }
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function bnNum(n) { return lang() === 'bn' ? String(n).replace(/\d/g, function (d) { return '০১২৩৪৫৬৭৮৯'.charAt(d); }) : String(n); }

  /* ---------- ডেটা ---------- */
  var DATA = (window.AIT_GLOSSARY || []).filter(function (x) { return SUBJ[x.s]; });
  DATA.sort(function (a, b) { return a.en.toLowerCase() < b.en.toLowerCase() ? -1 : 1; });
  function norm(s) { return String(s || '').normalize('NFC').toLowerCase().replace(/[​‌‍﻿]/g, '').replace(/\s+/g, ' ').trim(); }
  DATA.forEach(function (x) { x._en = norm(x.en); x._bn = norm(x.bn); x._d = norm(x.d + ' ' + x.x); });
  var counts = { all: DATA.length, p: 0, c: 0, b: 0 };
  DATA.forEach(function (x) { counts[x.s]++; });

  var state = { subj: 'all', q: '' };

  /* ---------- খোঁজা ও র‍্যাঙ্ক ---------- */
  function wordStart(h, t) { return h.indexOf(' ' + t) > -1 || h.indexOf('(' + t) > -1 || h.indexOf('-' + t) > -1; }
  function scoreItem(x, toks) {
    var total = 0;
    for (var i = 0; i < toks.length; i++) {
      var t = toks[i], sc = 0;
      if (x._en === t || x._bn === t) sc = 100;
      else if (x._en.indexOf(t) === 0 || x._bn.indexOf(t) === 0) sc = 60;
      else if (wordStart(x._en, t) || wordStart(x._bn, t)) sc = 40;
      else if (x._en.indexOf(t) > -1 || x._bn.indexOf(t) > -1) sc = 25;
      else if (x._d.indexOf(t) > -1) sc = 8;
      if (!sc) return 0;
      total += sc;
    }
    return total;
  }
  function search() {
    var toks = norm(state.q).split(' ').filter(Boolean), list;
    list = DATA.filter(function (x) { return state.subj === 'all' || x.s === state.subj; });
    if (!toks.length) return { list: list, toks: toks };
    var scored = [];
    list.forEach(function (x) { var s = scoreItem(x, toks); if (s) scored.push({ x: x, s: s }); });
    scored.sort(function (a, b) { return b.s - a.s || (a.x._en < b.x._en ? -1 : 1); });
    return { list: scored.map(function (o) { return o.x; }), toks: toks };
  }

  /* ম্যাচ হওয়া অংশ হাইলাইট (নিরাপদ: আগে এস্কেপ, পরে mark) */
  function hl(text, toks) {
    text = String(text || '');
    if (!toks.length) return esc(text);
    var low = text.normalize('NFC').toLowerCase(), marks = [];
    toks.forEach(function (t) {
      var i = 0; if (!t) return;
      while ((i = low.indexOf(t, i)) > -1) { marks.push([i, i + t.length]); i += t.length; }
    });
    if (!marks.length) return esc(text);
    marks.sort(function (a, b) { return a[0] - b[0]; });
    var out = '', pos = 0;
    marks.forEach(function (m) {
      if (m[1] <= pos) return;
      var s = Math.max(m[0], pos);
      out += esc(text.slice(pos, s)) + '<mark>' + esc(text.slice(s, m[1])) + '</mark>';
      pos = m[1];
    });
    return out + esc(text.slice(pos));
  }

  /* ---------- রেন্ডার ---------- */
  function render() {
    var t = T(), res = search(), box = $('glList');
    $('glCount').textContent = t.found(bnNum(res.list.length));
    if (!res.list.length) { box.innerHTML = '<div class="gl-empty">' + esc(t.none) + '</div>'; return; }
    var html = '';
    res.list.forEach(function (x, i) {
      var sj = SUBJ[x.s];
      html += '<article class="gl-item gl-s-' + x.s + '" data-i="' + DATA.indexOf(x) + '">' +
        '<div class="gl-top"><span class="gl-tag">' + sj.ic + ' ' + esc(sj[lang()]) + '</span>' +
        (x.x ? '<span class="gl-x">' + hl(x.x, res.toks) + '</span>' : '') + '</div>' +
        '<h4 class="gl-en">' + hl(x.en, res.toks) + '</h4>' +
        '<div class="gl-bn">' + hl(x.bn, res.toks) + '</div>' +
        '<p class="gl-def">' + hl(x.d, res.toks) + '</p>' +
        '<div class="gl-acts"><button type="button" class="gl-btn gl-ask">' + esc(t.ask) + '</button>' +
        '<button type="button" class="gl-btn gl-copy">' + esc(t.copy) + '</button></div></article>';
    });
    box.innerHTML = html;
    box.scrollTop = 0;
  }
  function labels() {
    var t = T();
    $('glTitle').textContent = t.title; $('glSub').textContent = t.sub;
    $('glSearch').placeholder = t.ph; $('glClose').setAttribute('aria-label', t.close);
    $('glClear').setAttribute('aria-label', t.clear);
    var chips = $('glChips').children;
    for (var i = 0; i < chips.length; i++) {
      var k = chips[i].getAttribute('data-k'), name = k === 'all' ? t.all : SUBJ[k][lang()];
      chips[i].innerHTML = (k === 'all' ? '' : SUBJ[k].ic + ' ') + esc(name) + ' <b>' + bnNum(counts[k]) + '</b>';
      chips[i].classList.toggle('on', state.subj === k);
    }
    var nb = $('btnGlossary'); if (nb) { var tx = nb.querySelector('.btn-text'); if (tx) tx.textContent = t.btn; }
  }

  /* ---------- মডাল ---------- */
  function build() {
    if ($('glModal')) return;
    var m = document.createElement('div');
    m.id = 'glModal'; m.className = 'gl-overlay'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true');
    m.innerHTML =
      '<div class="gl-card">' +
        '<div class="gl-head"><div class="gl-ico">📚</div><div class="gl-ttl"><h3 id="glTitle"></h3><p id="glSub"></p></div>' +
        '<button type="button" class="gl-close" id="glClose">&times;</button></div>' +
        '<div class="gl-sbar"><span class="gl-mag">🔍</span><input id="glSearch" type="text" autocomplete="off" spellcheck="false" data-gramm="false">' +
        '<button type="button" class="gl-clear" id="glClear" hidden>&times;</button></div>' +
        '<div class="gl-chips" id="glChips">' +
          '<button type="button" data-k="all"></button><button type="button" data-k="p"></button>' +
          '<button type="button" data-k="c"></button><button type="button" data-k="b"></button></div>' +
        '<div class="gl-meta" id="glCount"></div>' +
        '<div class="gl-list" id="glList"></div>' +
      '</div>';
    document.body.appendChild(m);

    var input = $('glSearch');
    input.addEventListener('input', function () { state.q = input.value; $('glClear').hidden = !input.value; render(); });
    $('glClear').addEventListener('click', function () { input.value = ''; state.q = ''; $('glClear').hidden = true; render(); input.focus(); });
    $('glChips').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      state.subj = b.getAttribute('data-k'); labels(); render();
    });
    $('glClose').addEventListener('click', close);
    m.addEventListener('mousedown', function (e) { if (e.target === m) close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && m.classList.contains('open')) close(); });

    $('glList').addEventListener('click', function (e) {
      var card = e.target.closest('.gl-item'); if (!card) return;
      var x = DATA[Number(card.getAttribute('data-i'))]; if (!x) return;
      if (e.target.closest('.gl-ask')) { ask(x); return; }
      var cp = e.target.closest('.gl-copy');
      if (cp) {
        var txt = x.en + ' — ' + x.bn + ': ' + x.d + (x.x ? ' (' + x.x + ')' : '');
        var done = function () { var o = cp.textContent; cp.textContent = T().copied; setTimeout(function () { cp.textContent = T().copy; }, 1400); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, done); else done();
      }
    });
  }
  function open() {
    build(); labels(); render();
    $('glModal').classList.add('open'); document.body.classList.add('gl-lock');
    setTimeout(function () { var i = $('glSearch'); if (i) i.focus(); }, 60);
  }
  function close() {
    var m = $('glModal'); if (m) m.classList.remove('open');
    document.body.classList.remove('gl-lock');
  }
  /* প্রশ্ন বক্সে বসায়, নিজে থেকে পাঠায় না — শিক্ষার্থী দেখে নিজে "প্রশ্ন করুন" চাপবে */
  function ask(x) {
    close();
    var ta = $('userQuestionInput');
    if (!ta) return;
    ta.value = T().q(x.en, x.bn);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    try { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) {}
  }

  /* ---------- নেভ বাটন ---------- */
  var BOOK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><line x1="9" y1="7" x2="15" y2="7"/><line x1="9" y1="11" x2="13" y2="11"/></svg>';
  function ensureButton() {
    if ($('btnGlossary')) return;
    var menu = $('navCenterMenu'); if (!menu) return;
    var b = document.createElement('button');
    b.id = 'btnGlossary'; b.type = 'button'; b.className = 'nav-btn nav-btn-ghost';
    b.innerHTML = BOOK + '<span class="btn-text"></span>';
    b.querySelector('.btn-text').textContent = T().btn;
    var after = $('btnSmartNotes');
    if (after && after.parentNode === menu) menu.insertBefore(b, after.nextSibling); else menu.appendChild(b);
    b.addEventListener('click', open);
  }

  function init() {
    ensureButton();
    var menu = $('navCenterMenu');
    if (menu && window.MutationObserver) new MutationObserver(function () { if (!$('btnGlossary')) ensureButton(); }).observe(menu, { childList: true });
    if (typeof window.setLanguage === 'function') {
      var orig = window.setLanguage;
      window.setLanguage = function () {
        var r = orig.apply(this, arguments);
        try { if ($('glModal')) { labels(); render(); } else { var nb = $('btnGlossary'); if (nb) nb.querySelector('.btn-text').textContent = T().btn; } } catch (e) {}
        return r;
      };
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.AITGlossary = { open: open, close: close };
})();
