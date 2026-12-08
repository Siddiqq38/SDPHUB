// Pencarian customer yang tahan salah ketik, dijalankan di browser atas daftar ringkas customer (cepat untuk ribuan baris).
// Contoh: "hal mala" tetap memunculkan "Halo Sablon"; "CUS12" atau "12" menemukan CUS-00012; nomor HP juga bisa.
// Dipakai public/app.js dan diuji di test/unit.test.ts.
(function (g) {
  'use strict';
  var norm = function (s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); };
  var digits = function (s) { return String(s || '').replace(/\D+/g, ''); };
  // Jarak edit (Damerau-Levenshtein terbatas). Berhenti lebih awal bila sudah melewati max.
  function dist(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    var pp = null, prev = [], i, j;
    for (j = 0; j <= b.length; j++) prev.push(j);
    for (i = 1; i <= a.length; i++) {
      var cur = [i], low = i;
      for (j = 1; j <= b.length; j++) {
        var v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (pp && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, pp[j - 2] + 1);
        cur.push(v); if (v < low) low = v;
      }
      if (low > max) return max + 1;
      pp = prev; prev = cur;
    }
    return prev[b.length];
  }
  // Seberapa cocok satu kata ketikan t dengan satu kata nama w (0 sampai 1).
  function wordScore(t, w) {
    if (w === t) return 1;
    if (w.indexOf(t) === 0) return 0.9;
    if (t.length < 3) return 0;
    if (w.indexOf(t) > 0) return 0.7;
    var max = t.length >= 7 ? 2 : 1;
    if (dist(t, w, max) <= max) return 0.75;
    if (w.length > t.length && dist(t, w.slice(0, t.length), max) <= max) return 0.6;
    return 0;
  }
  function prep(c) {
    if (!c._m) {
      var n = norm(c.name);
      c._m = { words: n.split(' ').filter(Boolean), flat: n.replace(/ /g, ''), code: norm(c.code).replace(/ /g, ''), num: digits(c.code), wa: digits(c.wa) };
    }
    return c._m;
  }
  function score(c, q) {
    var m = prep(c), best = 0;
    // Kode customer
    if (q.flat && m.code) {
      if (m.code === q.flat) best = 1.2;
      else if (q.flat.length >= 2 && m.code.indexOf(q.flat) === 0) best = 1;
      else {
        // "12" atau "cus12" untuk CUS-00012: huruf depan (bila diketik) dan angka harus sama
        var p = /^([a-z]*)(\d+)$/.exec(q.flat), k = /^([a-z]*)(\d+)$/.exec(m.code);
        if (p && k && (!p[1] || p[1] === k[1]) && Number(p[2]) === Number(k[2])) best = 1;
      }
    }
    // Nomor HP (minimal 5 angka)
    if (q.num.length >= 5 && q.num === q.flat && m.wa) {
      var tail = q.num.replace(/^(62|0)/, '');
      if (m.wa.indexOf(tail) >= 0) best = Math.max(best, 0.9);
    }
    // Nama: rata-rata kecocokan tiap kata ketikan dengan kata terdekat di nama
    if (q.words.length && m.words.length) {
      var sum = 0;
      q.words.forEach(function (t) { var b = 0; m.words.forEach(function (w) { var s = wordScore(t, w); if (s > b) b = s; }); sum += b; });
      var s = sum / q.words.length;
      if (q.flat.length >= 2 && m.flat.indexOf(q.flat) === 0) s = Math.max(s, 0.95);
      else if (q.flat.length >= 3 && m.flat.indexOf(q.flat) > 0) s = Math.max(s, 0.8);
      if (s > 0 && wordScore(q.words[0], m.words[0]) >= 0.75) s += 0.05; // kata pertama cocok
      best = Math.max(best, s);
    }
    return best;
  }
  /** Urutkan customer menurut kemiripan dengan ketikan. Kosong = customer dengan kunjungan terbaru. */
  function rankCustomers(list, text, limit) {
    limit = limit || 10;
    var raw = String(text || '').trim();
    var byRecent = function (a, b) { var x = a.last_visit || '', y = b.last_visit || ''; return x < y ? 1 : x > y ? -1 : (a.name < b.name ? -1 : 1); };
    if (!raw) return list.slice().sort(byRecent).slice(0, limit);
    var n = norm(raw), q = { words: n.split(' ').filter(Boolean), flat: n.replace(/ /g, ''), num: digits(raw) };
    var hits = [];
    for (var i = 0; i < list.length; i++) { var s = score(list[i], q); if (s >= 0.4) hits.push({ c: list[i], s: s }); }
    hits.sort(function (a, b) { return b.s - a.s || (b.c.active || 0) - (a.c.active || 0) || byRecent(a.c, b.c); });
    return hits.slice(0, limit).map(function (h) { return h.c; });
  }
  g.SDPMatch = { rankCustomers: rankCustomers, norm: norm, dist: dist };
})(typeof window !== 'undefined' ? window : globalThis);
