/* ============================================================
   AI Teacher — Smart Notes: ছবি → লেখা (OCR)  [v2]
   - ছবির লেখা ব্যবহারকারীর ব্রাউজারেই পড়া হয় (Tesseract.js) -> API টোকেন লাগে না, ছবি সার্ভারে যায় না
   - ভাষা বাছাই বাদ: সবসময় বাংলা + ইংরেজি একসাথে (সংখ্যা/চিহ্নসহ) পড়া হয়
   - দুইবার পড়ে (লাইন-মোড + শব্দ-মোড) সবচেয়ে ভালো অংশ জোড়া লাগায়; লাল/সবুজ/হলুদ দাগ মুছে ফেলে;
     MCQ অপশনের চিহ্ন ((ক)(খ)(গ)(ঘ) / A B C D) ক্রম ধরে ঠিক করে
   - ফলাফল Smart Notes-এর টেক্সট বক্সে বসে; ব্যবহারকারী ঠিক করে নিয়ে "নোট ও সারসংক্ষেপ তৈরি করো" চাপলে তবেই API ব্যবহার হয়
   - script.js / পুরনো ফাইল বদলানো হয়নি; শুধু #smartNotesModal-এর ভেতরে টুলবার যোগ করে
   ============================================================ */
(function () {
  'use strict';

  var TESS_SRC = 'https://cdn.jsdelivr.net/npm/tesseract.js@7/dist/tesseract.min.js';
  var LOCAL_LANG = '/ocr-lang';          // ঐচ্ছিক: ben.traineddata.gz + eng.traineddata.gz এখানে রাখলে নিজের সাইট থেকেই নামবে
  var LANGS = 'ben+eng';                 // ভাষা এখন স্থির
  var TARGET_W = 2400;                   // লেখার সাইজ ঠিক রাখতে ছবি এই চওড়ার কাছাকাছি আনা হয়
  var MAX_W = 2800, MAX_UP = 3.5, MAX_PIXELS = 12e6;
  var MIN_CONF = 45;                     // এর নিচের আত্মবিশ্বাসের লাইন (হাতের দাগ/ময়লা) বাদ যায়
  var MAX_FILE = 25 * 1024 * 1024;
  var IDLE_MS = 90000;                   // কাজ শেষে ৯০ সেকেন্ড পর মেমরি ছেড়ে দেয়

  /*PURE-START*/
  /* কোনো পিক্সেল সবুজ-প্রধান হলে (টিক চিহ্ন/সবুজ হাইলাইট) সাদা; নইলে লাল ও সবুজের বড়টা নিয়ে ধূসর বানায়:
     লাল কালির দাগ/বক্স ও হলুদ হাইলাইটার মিলিয়ে যায়, কালো লেখা থাকে। তারপর কনট্রাস্ট টেনে দেয় */
  function inkVal(d, j) {
    var r = d[j], g = d[j + 1], b = d[j + 2];
    if (g > r + 35 && g > b + 35) return 255;
    return r > g ? r : g;
  }
  function toInkGray(d, n) {
    var hist = new Uint32Array(256), i, v;
    for (i = 0; i < n; i++) hist[inkVal(d, i * 4)]++;
    var lo = 0, hi = 255, acc = 0, cut = n * 0.01;
    for (i = 0; i < 256; i++) { acc += hist[i]; if (acc >= cut) { lo = i; break; } }
    acc = 0; cut = n * 0.01;
    for (i = 255; i >= 0; i--) { acc += hist[i]; if (acc >= cut) { hi = i; break; } }
    if (hi - lo < 40) { lo = 0; hi = 255; }
    var k = 255 / (hi - lo);
    for (i = 0; i < n; i++) {
      v = (inkVal(d, i * 4) - lo) * k; v = v < 0 ? 0 : (v > 255 ? 255 : v);
      d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255;
    }
  }

  /* কিছু শব্দ -> একটি "সারি" (লেখা, ডান-বাম সীমা, উচ্চতা, মান) */
  function mkRow(ws, src) {
    var x0 = 1e9, x1 = 0, y0 = 1e9, y1 = 0, sc = 0, cw = 0, cl = 0, parts = [];
    var bnN = 0, laN = 0;
    (ws || []).forEach(function (w) { var t = String(w.text || ''); bnN += (t.match(/[ঀ-৿]/g) || []).length; laN += (t.match(/[A-Za-z]/g) || []).length; });
    var bnRow = bnN > laN;
    (ws || []).forEach(function (w) {
      var t = String(w.text || '').replace(/\s+/g, ' ').trim(); if (!t) return;
      /* বাংলা-প্রধান সারিতে ছোট ও অনিশ্চিত ইংরেজি টুকরো (sel, THE) ময়লা ধরে বাদ */
      if (bnRow && /^[A-Za-z]{1,4}$/.test(t) && (w.confidence || 0) < 60) return;
      var b = w.bbox || { x0: 0, x1: 0, y0: 0, y1: 0 }, L = Math.min(t.length, 8), c = w.confidence || 0;
      if (b.x0 < x0) x0 = b.x0; if (b.x1 > x1) x1 = b.x1; if (b.y0 < y0) y0 = b.y0; if (b.y1 > y1) y1 = b.y1;
      sc += c / 100 * L; cw += c * L; cl += L; parts.push(t);
    });
    if (!parts.length) return null;
    return { t: parts.join(' '), x0: x0, x1: x1, y: (y0 + y1) / 2, h: Math.max(1, y1 - y0), score: sc, conf: cl ? cw / cl : 0, src: src };
  }
  function median(a) { a = a.slice().sort(function (p, q) { return p - q; }); return a.length ? a[a.length >> 1] : 20; }

  /* Tesseract-এর নিজের লাইন থেকে সারি */
  function lineRows(blocks, src) {
    var rows = [];
    (blocks || []).forEach(function (b) {
      (b.paragraphs || []).forEach(function (p) {
        (p.lines || []).forEach(function (l) {
          var ws = (l.words && l.words.length) ? l.words : [{ text: l.text, confidence: l.confidence, bbox: l.bbox }];
          var r = mkRow(ws, src); if (r) rows.push(r);
        });
      });
    });
    return rows;
  }
  /* শব্দ-মোডে (ছড়ানো লেখা) শব্দগুলো উচ্চতা ধরে সারিতে সাজায়: অপশনের চিহ্ন ও মান এক সারিতে আসে */
  function wordRows(blocks, src) {
    var words = [];
    (blocks || []).forEach(function (b) { (b.paragraphs || []).forEach(function (p) { (p.lines || []).forEach(function (l) {
      (l.words || []).forEach(function (w) {
        var t = String(w.text || '').trim();
        if (!t || !w.bbox) return;
        if ((w.confidence || 0) < 30 && t.length <= 3) return;       // ছোট ও একদম অনিশ্চিত টুকরো (ময়লা/কালির ছিটা) বাদ
        words.push(w);
      });
    }); }); });
    if (!words.length) return [];
    var mh = median(words.map(function (w) { return w.bbox.y1 - w.bbox.y0; }));
    words.sort(function (a, b) { return (a.bbox.y0 + a.bbox.y1) - (b.bbox.y0 + b.bbox.y1); });
    var groups = [];
    words.forEach(function (w) {
      /* একই সারি = উচ্চতায় যথেষ্ট ওভারল্যাপ (বড় গোল চিহ্ন + ছোট মান একসাথে আসে), অথবা কেন্দ্র কাছাকাছি */
      var y0 = w.bbox.y0, y1 = w.bbox.y1, cy = (y0 + y1) / 2, g = groups[groups.length - 1], same = false;
      if (g) {
        same = Math.abs(cy - g.cy) < mh * 0.5 ||
          (cy >= g.y0 && cy <= g.y1 && g.cy >= y0 && g.cy <= y1);   // দুটির কেন্দ্র পরস্পরের ভেতরে
      }
      if (same) { g.w.push(w); g.y0 = Math.min(g.y0, y0); g.y1 = Math.max(g.y1, y1); g.cy = (g.y0 + g.y1) / 2; }
      else groups.push({ cy: cy, y0: y0, y1: y1, w: [w] });
    });
    var rows = [];
    groups.forEach(function (g) {
      g.w.sort(function (a, b) { return a.bbox.x0 - b.bbox.x0; });
      var r = mkRow(g.w, src); if (r) rows.push(r);
    });
    return rows;
  }
  /* দুই পড়ার ফল জোড়া: একই উচ্চতার সারির মধ্যে যেটার মান বেশি সেটা রাখে (সমান হলে প্রথমটা) */
  function mergeRows(a, b) {
    var all = (a || []).concat(b || []);
    if (!all.length) return [];
    all.sort(function (p, q) { return p.y - q.y || (p.src < q.src ? -1 : 1); });
    var tol = median(all.map(function (r) { return r.h; })) * 0.6, out = [], cur = null;
    all.forEach(function (r) {
      if (cur && Math.abs(r.y - cur.y) < tol) { if (r.score > cur.best.score + 0.01) cur.best = r; }
      else { cur = { y: r.y, best: r }; out.push(cur); }
    });
    return out.map(function (c) { return c.best; });
  }
  /* সারি -> লেখা: অস্পষ্ট সারি বাদ; পুরো-চওড়া সারি (যা পরের সারিতে গড়িয়েছে) জোড়া, ছোট/শেষ সারি আলাদা */
  function rowsToText(rows, minConf) {
    var keep = [], dropped = 0, maxW = 0;
    (rows || []).forEach(function (r) {
      if (r.conf < minConf) { dropped++; return; }
      var w = r.x1 - r.x0; if (w > maxW) maxW = w;
      keep.push({ t: r.t, w: w });
    });
    var out = '';
    keep.forEach(function (r, i) {
      if (!i) { out = r.t; return; }
      var prev = keep[i - 1], join = prev.w >= 0.8 * maxW && !/[।?!:;]$/.test(prev.t);
      out += (join ? ' ' : '\n') + r.t;
    });
    return { text: out, dropped: dropped, kept: keep.length };
  }

  /* ছোটখাটো চেনা ভুল ঠিক: দাঁড়ির জায়গায় | বা ৷, বাড়তি ফাঁকা */
  function cleanChars(t) {
    t = String(t || '').normalize('NFC').replace(/[​﻿]/g, '');
    t = t.replace(/৷/g, '।').replace(/([ঀ-৿\)])[ \t]*\|(?=\s|$)/g, '$1।');
    t = t.split('\n').map(function (l) { return l.replace(/[ \t]{2,}/g, ' ').trim(); }).join('\n');
    return t.replace(/\n{3,}/g, '\n\n').trim();
  }

  /* "(a) (b) (c) (d)" অপশন-চিহ্ন এক লাইনে ভুল পড়া হলে ঠিক করে (শুধু যে লাইনে ঠিক ৪টি চিহ্ন আছে) */
  function fixOptions(text) {
    var SETS = ['abcd', 'ABCD', '1234', '১২৩৪', 'কখগঘ'];
    return String(text).split('\n').map(function (line) {
      var re = /[(（]\s*([^()（）\s]{1,2})\s*[)）]/g, m = [], x;
      while ((x = re.exec(line))) m.push(x[1]);
      if (m.length !== 4) return line;
      var best = -1, bestSet = null;
      SETS.forEach(function (s) {
        var c = 0; for (var i = 0; i < 4; i++) if (m[i] === s.charAt(i)) c++;
        if (c > best) { best = c; bestSet = s; }
      });
      if (best === 4) return line;
      if (best < 2) { if (/[কখগঘ]/.test(m.join(''))) return line; bestSet = 'abcd'; }
      var i2 = 0;
      var out = line.replace(re, function () { return '(' + bestSet.charAt(i2++) + ')'; });
      return out.replace(/^\s*[^\sঀ-৿A-Za-z(（]{1,2}\s+(?=[(（])/, '');
    }).join('\n');
  }

  /* আলাদা আলাদা লাইনে থাকা ৪টি MCQ অপশনের চিহ্ন (ভুল পড়া: ®, @, NP, 0) ইত্যাদি) ক্রম ধরে ঠিক করে।
     শুধু তখনই বদলায় যখন ৪টি ছোট লাইনের অন্তত ২-৩টিতে অপশন-চিহ্নের মতো কিছু আছে */
  function fixMcqLabels(text) {
    var lines = String(text).split('\n'), fixed = false;
    var LAB1 = /^[(\[]?[A-Za-zক-ঘ0-9১-৪][)\]]$/, LAB2 = /^[(\[]?[A-Da-dক-ঘ][)\].]?$/,
        SYM = /^[^\sA-Za-z0-9ঀ-৿]{1,4}$/, GARB = /^[A-Z]{1,2}$/;
    function parts(line) {
      var m = /^\s*(\S+)(?:\s+([\s\S]*))?$/.exec(line);
      return m ? { tok: m[1], rest: (m[2] || '').trim() } : { tok: '', rest: '' };
    }
    function isLab(p) { return LAB1.test(p.tok) || LAB2.test(p.tok) || SYM.test(p.tok) || (GARB.test(p.tok) && !!p.rest); }
    function core(tok) { return tok.replace(/^[(\[]|[)\].]$/g, ''); }
    var SETS = ['ABCD', 'কখগঘ', '1234', '১২৩৪'];
    for (var i = 0; i + 3 < lines.length; i++) {
      var win = lines.slice(i, i + 4), ok = true, labs = 0, ps = [];
      for (var k = 0; k < 4; k++) {
        if (!win[k].trim() || win[k].length > 70 || /[?？]/.test(win[k])) { ok = false; break; }
        var p = parts(win[k]); ps.push(p); if (isLab(p)) labs++;
      }
      if (!ok) continue;
      var need = (i > 0 && /[?？]/.test(lines[i - 1])) ? 2 : 3;
      if (labs < need) continue;
      var bestSet = null, bestN = 0, lower = 0, upper = 0;
      SETS.forEach(function (s) {
        var n = 0;
        ps.forEach(function (p, idx) {
          if (!isLab(p)) return;
          var c = core(p.tok);
          if (c.length === 1 && c.toUpperCase() === s.charAt(idx) && s === 'ABCD') { n++; } else if (c === s.charAt(idx)) n++;
        });
        if (n > bestN) { bestN = n; bestSet = s; }
      });
      if (!bestSet) {
        var ctx = lines[i - 1] || '', bnN = (ctx.match(/[ঀ-৿]/g) || []).length, laN = (ctx.match(/[A-Za-z]/g) || []).length;
        bestSet = bnN > laN ? 'কখগঘ' : 'ABCD';
      }
      ps.forEach(function (p, idx) { if (bestSet === 'ABCD' && isLab(p) && /^[(\[]?[a-d][)\].]?$/.test(p.tok)) lower++; else if (bestSet === 'ABCD' && isLab(p) && /^[(\[]?[A-D][)\].]?$/.test(p.tok)) upper++; });
      var lowerCase = bestSet === 'ABCD' && lower > upper;
      for (var j = 0; j < 4; j++) {
        var q = ps[j], lab = bestSet.charAt(j), val;
        if (lowerCase) lab = lab.toLowerCase();
        if (isLab(q)) val = q.rest;
        else if (/^[A-Za-z]{1,2}$/.test(win[j].trim())) val = '';
        else val = win[j].trim();
        lines[i + j] = lab + ') ' + (val || '?');
      }
      fixed = true; i += 3;
    }
    return fixed ? lines.join('\n') : String(text);
  }
  /*PURE-END*/

  /* ---------- ভাষা ---------- */
  var TX = {
    bn: {
      pick: 'ছবি থেকে লেখা',
      clean: 'অস্পষ্ট লাইন/হাতের দাগ বাদ দিন', cancel: '✕ বাতিল',
      hint: 'ছবির লেখা আপনার ফোন/কম্পিউটারেই পড়া হয়। বাংলা, ইংরেজি ও সংখ্যা একসাথে পড়া হয়; জটিল সূত্র/গাণিতিক চিহ্ন ভুল আসতে পারে, নিচের বক্সে ঠিক করে নিন।',
      free: '', chars: ' অক্ষর',
      making: 'ছবি তৈরি হচ্ছে…', loading: 'টুল ও ভাষার ডেটা নামছে (শুধু প্রথমবার)… ', reading: 'লেখা পড়া হচ্ছে… ',
      tessFail: 'লেখা-পড়ার টুল লোড হয়নি। ইন্টারনেট দেখে আবার চেষ্টা করুন।',
      badImg: 'ছবিটি খোলা যায়নি। JPG বা PNG ছবি দিন।', notImg: 'শুধু ছবি দিন।', big: 'ছবি অনেক বড় (২৫ MB-এর বেশি)।',
      none: 'কোনো লেখা পাওয়া যায়নি। স্পষ্ট ও সোজা করে তোলা ছবি দিন।',
      cancelled: 'বাতিল করা হয়েছে।', failed: 'লেখা পড়া যায়নি, আবার চেষ্টা করুন।',
      done: function (k, d) { return '✓ ' + bn(k) + 'টি লাইন যোগ হয়েছে' + (d ? ' • ' + bn(d) + 'টি অস্পষ্ট লাইন বাদ গেছে' : '') + ' • সারসংক্ষেপের আগে একবার দেখে নিন'; },
      optFix: ' • অপশনের চিহ্ন ক্রম ধরে ঠিক করা হয়েছে (যেখানে ? আছে সেটা মিলিয়ে নিন)',
      drop: 'ছবি এখানে ছেড়ে দিন'
    },
    en: {
      pick: 'Text from image',
      clean: 'Skip unclear lines / handwriting marks', cancel: '✕ Cancel',
      hint: 'The image is read on your own device. Bangla, English and numbers are read together; complex formulas/maths symbols may come out wrong, so fix them in the box below.',
      free: '', chars: ' characters',
      making: 'Preparing image…', loading: 'Downloading the tool and language data (first time only)… ', reading: 'Reading text… ',
      tessFail: 'Could not load the text reader. Check your internet and try again.',
      badImg: 'Could not open the image. Please use a JPG or PNG.', notImg: 'Please choose an image.', big: 'Image is too large (over 25 MB).',
      none: 'No text found. Use a clear, straight photo.',
      cancelled: 'Cancelled.', failed: 'Could not read the text, please try again.',
      done: function (k, d) { return '✓ ' + k + ' lines added' + (d ? ' • ' + d + ' unclear lines skipped' : '') + ' • please check it before summarising'; },
      optFix: ' • option markers re-numbered in order (check any line showing ?)',
      drop: 'Drop the image here'
    }
  };
  function lang() { try { return currentLanguage === 'en' ? 'en' : 'bn'; } catch (e) { return 'bn'; } }
  function T() { return TX[lang()]; }
  function bn(n) { return lang() === 'bn' ? String(n).replace(/\d/g, function (d) { return '০১২৩৪৫৬৭৮৯'.charAt(d); }) : String(n); }
  function $(id) { return document.getElementById(id); }
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) {} }

  /* ---------- Tesseract (প্রথমবার লাগলে লোড) ---------- */
  var tessP = null, worker = null, workerKey = '', idleT = null, langPathP = null, runId = 0, busy = false;
  var progressCb = function () {};

  function loadTess() {
    if (window.Tesseract) return Promise.resolve();
    if (tessP) return tessP;
    tessP = new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = TESS_SRC; s.async = true;
      s.onload = function () { res(); };
      s.onerror = function () { tessP = null; rej(new Error('load')); };
      document.head.appendChild(s);
    });
    return tessP;
  }
  function headOk(url) {
    return fetch(url, { method: 'HEAD', cache: 'no-store' }).then(function (r) {
      return r.ok && !/text\/html/i.test(r.headers.get('content-type') || '');
    }).catch(function () { return false; });
  }
  function detectLangPath() {            // নিজের সাইটে /ocr-lang থাকলে সেটা, না থাকলে Tesseract-এর ডিফল্ট CDN
    if (!langPathP) langPathP = Promise.all([headOk(LOCAL_LANG + '/ben.traineddata.gz'), headOk(LOCAL_LANG + '/eng.traineddata.gz')])
      .then(function (a) { return a[0] && a[1] ? LOCAL_LANG : undefined; });
    return langPathP;
  }
  function killWorker() {
    clearTimeout(idleT);
    if (worker) { try { worker.terminate(); } catch (e) {} }
    worker = null; workerKey = '';
  }
  function getWorker(langs, onProgress) {
    progressCb = onProgress;             // চলতি কাজের প্রগ্রেস (worker পুনর্ব্যবহার হলেও ঠিক থাকে)
    if (worker && workerKey === langs) return Promise.resolve(worker);
    killWorker();
    return Promise.all([loadTess(), detectLangPath()]).then(function (r) {
      var opts = {
        logger: function (m) {
          if (!m) return;
          if (m.status === 'recognizing text') progressCb('reading', m.progress);
          else if (/load|initializ/i.test(m.status || '')) progressCb('loading', m.progress);
        }
      };
      if (r[1]) opts.langPath = r[1];
      return window.Tesseract.createWorker(langs, 1, opts);
    }).then(function (w) {
      return w.setParameters({ preserve_interword_spaces: '1' }).then(function () {
        worker = w; workerKey = langs; return w;
      });
    });
  }
  /* এক পাস: নির্দিষ্ট লেআউট-মোডে পড়ে */
  function pass(w, canvas, psm) {
    return w.setParameters({ tessedit_pageseg_mode: psm }).then(function () {
      return w.recognize(canvas, {}, { text: true, blocks: true });
    }).then(function (res) { return (res && res.data) || {}; });
  }

  /* ---------- ছবি তৈরি ---------- */
  function viaImg(file) {
    return new Promise(function (res, rej) {
      var u = URL.createObjectURL(file), im = new Image();
      im.onload = function () { URL.revokeObjectURL(u); res(im); };
      im.onerror = function () { URL.revokeObjectURL(u); rej(new Error('decode')); };
      im.src = u;
    });
  }
  function loadBitmap(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () { return viaImg(file); });
    }
    return viaImg(file);
  }
  function prepCanvas(src) {
    var w = src.naturalWidth || src.width, h = src.naturalHeight || src.height;
    if (!w || !h) throw new Error('decode');
    var sc = Math.min(Math.max(TARGET_W / w, 1), MAX_UP);
    if (w * sc > MAX_W) sc = MAX_W / w;
    if (w * sc * h * sc > MAX_PIXELS) sc = Math.sqrt(MAX_PIXELS / (w * h));
    var cw = Math.max(1, Math.round(w * sc)), ch = Math.max(1, Math.round(h * sc));
    var c = document.createElement('canvas'); c.width = cw; c.height = ch;
    var x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.fillStyle = '#fff'; x.fillRect(0, 0, cw, ch);
    x.drawImage(src, 0, 0, cw, ch);
    if (src.close) { try { src.close(); } catch (e) {} }
    var id = x.getImageData(0, 0, cw, ch);
    toInkGray(id.data, cw * ch);
    x.putImageData(id, 0, 0);
    return c;
  }

  /* ---------- UI ---------- */
  function setMsg(text, kind) {
    var m = $('soMsg'); if (!m) return;
    m.textContent = text || ''; m.className = 'so-msg' + (kind ? ' ' + kind : '');
  }
  function setProg(p) {
    var bar = $('soProg'); if (!bar) return;
    if (p == null) { bar.hidden = true; return; }
    bar.hidden = false; $('soProgBar').style.width = Math.max(3, Math.min(100, Math.round(p * 100))) + '%';
  }
  function setBusy(b) {
    busy = b;
    var pick = $('soPick'); if (pick) pick.disabled = b;
    var c = $('soCancel'); if (c) c.hidden = !b;
    var m = $('smartNotesModal'); if (m) m.classList.toggle('so-busy', b);
  }
  function count() {
    var ta = $('smartNotesContent'), el = $('soCount'); if (!ta || !el) return;
    el.textContent = bn(ta.value.length) + (T().chars || '');
  }
  function insertText(t) {
    var ta = $('smartNotesContent'); if (!ta) return;
    var cur = ta.value.replace(/\s+$/, '');
    ta.value = cur ? cur + '\n\n' + t : t;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    count(); ta.focus();
    try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch (e) {}
  }

  function run(file) {
    if (busy) return;
    if (!file || !/^image\//.test(file.type || '')) { setMsg(T().notImg, 'err'); return; }
    if (file.size > MAX_FILE) { setMsg(T().big, 'err'); return; }
    var id = ++runId, minConf = $('soClean').checked ? MIN_CONF : 0, passNo = 0;
    ls('so_clean', $('soClean').checked ? '1' : '0');
    setBusy(true); setMsg(T().making); setProg(0.03);
    var canvas, blocksA = null, blocksB = null;
    loadBitmap(file).then(function (src) { canvas = prepCanvas(src); })
      .catch(function () { throw new Error('BADIMG'); })
      .then(function () {
        if (id !== runId) throw new Error('CANCEL');
        setMsg(T().loading);
        return getWorker(LANGS, function (kind, p) {
          if (id !== runId) return;
          if (kind === 'loading') { setMsg(T().loading + bn(Math.round((p || 0) * 100)) + '%'); setProg(p || 0.05); }
          else { var all = (passNo + (p || 0)) / 2; setMsg(T().reading + bn(Math.round(all * 100)) + '%'); setProg(all || 0.05); }
        });
      })
      .then(function (w) {
        if (id !== runId) throw new Error('CANCEL');
        passNo = 0;
        return pass(w, canvas, '6').then(function (dA) {      // পাস ১: লাইন-মোড (বাক্য/অনুচ্ছেদ ভালো পড়ে)
          blocksA = dA;
          if (id !== runId) throw new Error('CANCEL');
          passNo = 1;
          return pass(w, canvas, '11').then(function (dB) { blocksB = dB; }, function () { blocksB = null; });  // পাস ২: শব্দ-মোড (অপশন/ছোট টুকরো)
        });
      })
      .then(function () {
        if (id !== runId) throw new Error('CANCEL');
        var rowsA = lineRows(blocksA && blocksA.blocks, 'a'), rowsB = blocksB ? wordRows(blocksB.blocks, 'b') : [];
        var built = rowsToText(mergeRows(rowsA, rowsB), minConf), text = built.text;
        if (!text && blocksA && !blocksA.blocks) text = String(blocksA.text || '');
        var base = cleanChars(text), fixed = fixMcqLabels(fixOptions(base));
        var optFixed = fixed !== base && fixed !== fixOptions(base);
        if (!fixed.trim()) { setMsg(T().none, 'err'); return; }
        insertText(fixed);
        setMsg(T().done(built.kept || fixed.split('\n').length, built.dropped) + (optFixed ? T().optFix : ''), 'ok');
      })
      .catch(function (e) {
        var m = e && e.message;
        if (m === 'CANCEL') { setMsg(T().cancelled); return; }
        if (m === 'BADIMG') { setMsg(T().badImg, 'err'); return; }
        if (m === 'load') { setMsg(T().tessFail, 'err'); return; }
        killWorker(); setMsg(T().failed, 'err');
      })
      .then(function () {
        if (id === runId) { setBusy(false); setProg(null); idleT = setTimeout(killWorker, IDLE_MS); }
      });
  }
  function cancel() {
    runId++; killWorker(); setBusy(false); setProg(null); setMsg(T().cancelled);
  }

  function imageFrom(items) {
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it.kind === 'file' && /^image\//.test(it.type)) return it.getAsFile();
    }
    return null;
  }

  function texts() {
    var t = T();
    var set = function (id, v) { var e = $(id); if (e) e.textContent = v; };
    set('soPickTx', t.pick); set('soCleanTx', t.clean); set('soHint', t.hint); set('soFree', t.free);
    $('soCancel').textContent = t.cancel; $('soDropTx').textContent = t.drop;
    count();
  }

  function build() {
    var modal = $('smartNotesModal'), ta = $('smartNotesContent');
    if (!modal || !ta || $('soBar')) return;
    var body = ta.parentNode;
    var bar = document.createElement('div');
    bar.id = 'soBar'; bar.className = 'so-wrap';
    bar.innerHTML =
      '<div class="so-bar">' +
        '<button type="button" class="so-btn" id="soPick"><span class="so-ic">🖼️</span><span id="soPickTx"></span></button>' +
        '<label class="so-chk"><input type="checkbox" id="soClean"><span id="soCleanTx"></span></label>' +
        '<button type="button" class="so-cancel" id="soCancel" hidden></button>' +
        '<input type="file" id="soFile" accept="image/*" hidden>' +
      '</div>' +
      '<div class="so-prog" id="soProg" hidden><i id="soProgBar"></i></div>' +
      '<div class="so-msg" id="soMsg"></div>' +
      '<div class="so-hint" id="soHint"></div>';
    body.insertBefore(bar, ta);
    var foot = document.createElement('div');
    foot.className = 'so-foot';
    foot.innerHTML = '<span id="soCount"></span><span class="so-free" id="soFree"></span>';
    body.insertBefore(foot, ta.nextSibling);
    var drop = document.createElement('div');
    drop.className = 'so-drop'; drop.innerHTML = '<span id="soDropTx"></span>';
    body.style.position = body.style.position || 'relative';
    body.appendChild(drop);

    $('soClean').checked = ls('so_clean') !== '0';
    texts();

    $('soPick').addEventListener('click', function () { $('soFile').click(); });
    $('soFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) run(f);
    });
    $('soCancel').addEventListener('click', cancel);
    ta.addEventListener('input', count);
    ta.addEventListener('paste', function (e) {
      var f = e.clipboardData && imageFrom(e.clipboardData.items || []);
      if (f) { e.preventDefault(); run(f); }
    });
    var depth = 0;
    body.addEventListener('dragenter', function (e) { if (hasFiles(e)) { depth++; body.classList.add('so-over'); } });
    body.addEventListener('dragleave', function () { depth = Math.max(0, depth - 1); if (!depth) body.classList.remove('so-over'); });
    body.addEventListener('dragover', function (e) { if (hasFiles(e)) e.preventDefault(); });
    body.addEventListener('drop', function (e) {
      depth = 0; body.classList.remove('so-over');
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) { e.preventDefault(); run(f); }
    });
    function hasFiles(e) { var t = e.dataTransfer && e.dataTransfer.types; return t && [].indexOf.call(t, 'Files') > -1; }

    // মডাল বন্ধ হলে চলতি কাজ থামে ও মেমরি ছাড়ে
    var cb = [$('btnCloseSmartNotes'), $('btnCancelSmartNotes')];
    cb.forEach(function (b) { if (b) b.addEventListener('click', function () { if (busy) cancel(); else { clearTimeout(idleT); idleT = setTimeout(killWorker, 5000); } }); });
    // Smart Notes খোলার সময় চুপচাপ টুলের স্ক্রিপ্ট আনা শুরু (ছোট ফাইল), ভাষার ডেটা নয়
    ['btnSmartNotes', 'csNotes'].forEach(function (id) {
      var b = $(id); if (b) b.addEventListener('click', function () { loadTess().catch(function () {}); count(); });
    });
    document.addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('#csNotes')) { loadTess().catch(function () {}); count(); }
    });
    setInterval(count, 800);

    // ভাষা বদলালে লেখাও বদলায়
    if (typeof window.setLanguage === 'function') {
      var orig = window.setLanguage;
      window.setLanguage = function () { var r = orig.apply(this, arguments); try { texts(); } catch (e) {} return r; };
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
  window.SmartOCR = { run: run };
})();
