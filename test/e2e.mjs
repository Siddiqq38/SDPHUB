// Uji alur penuh ke server yang berjalan: `npm run dev` (database kosong) lalu `npm run test:e2e`.
const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:8787';
const BOOT = process.env.BOOTSTRAP_TOKEN ?? 'token-uji-lokal-0123456789';
const SHEETS = process.env.SHEETS === '1'; // backend Apps Script (lewat test/gas-harness.mjs)
let pass = 0, fail = 0;
const check = (label, cond, extra) => { if (cond) { pass++; console.log('  ok   ' + label); } else { fail++; console.log('  GAGAL ' + label + (extra !== undefined ? '  -> ' + JSON.stringify(extra).slice(0, 400) : '')); } };
const client = () => ({ cookie: '', csrf: '' });
async function call(cl, method, path, body, opts = {}) {
  const headers = {};
  if (cl?.cookie) headers.Cookie = cl.cookie;
  if (cl?.csrf && method !== 'GET') headers['X-CSRF-Token'] = cl.csrf;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = res.headers.get('set-cookie');
  if (sc && cl) cl.cookie = sc.split(';')[0];
  if (opts.raw) return res;
  let data = null;
  try { data = await res.json(); } catch { /* bukan JSON */ }
  return { status: res.status, data };
}
async function login(cl, username, password) {
  const r = await call(cl, 'POST', '/api/auth/login', { username, password });
  if (r.status === 200) cl.csrf = r.data.csrf;
  return r;
}
const PW = 'Awal12345abc', PW2 = 'Final12345xyz';
let n = 0;
const key = () => 'req-' + Date.now() + '-' + ++n;
async function upload(cl, kind, name = 'file.pdf') {
  const blob = new Blob(['isi uji ' + name], { type: kind === 'qc_photo' ? 'image/jpeg' : 'application/pdf' });
  if (SHEETS) return call(cl, 'POST', '/api/files/upload', { kind, file_name: name, content_type: blob.type, data: Buffer.from(await blob.arrayBuffer()).toString('base64') });
  const init = await call(cl, 'POST', '/api/files/init', { kind, file_name: name, content_type: blob.type, size_bytes: blob.size });
  if (init.status !== 201) return init;
  const { url, method, fields, file_field } = init.data.upload;
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  fd.set(file_field, blob, name);
  await fetch(url.startsWith('/') ? BASE + url : url, { method, body: fd });
  return call(cl, 'POST', '/api/files/confirm', { key: init.data.key });
}

async function main() {
  const anon = client(), master = client();
  console.log('# Master pertama dan keamanan dasar');
  let r = await call(anon, 'POST', '/api/bootstrap', { token: 'salah-salah-salah-salah', username: 'MASTER1', password: PW2, full_name: 'Admin Uji' });
  check('token bootstrap salah ditolak', r.status === 403, r);
  r = await call(anon, 'POST', '/api/bootstrap', { token: BOOT, username: 'MASTER1', password: PW2, full_name: 'Admin Uji' });
  check('master pertama dibuat', r.status === 200, r);
  r = await call(anon, 'POST', '/api/bootstrap', { token: BOOT, username: 'MASTER2', password: PW2, full_name: 'Dua' });
  check('bootstrap hanya sekali', r.status === 403, r);
  r = await login(master, 'master1', PW2);
  check('login (kode tidak membedakan huruf besar)', r.status === 200, r);
  for (const p of ['/api/state', '/api/files/qc_photo/x']) check('tanpa login 401: ' + p, (await call(anon, 'GET', p)).status === 401);
  if (!SHEETS) { // mode spreadsheet memakai token di body (tanpa cookie), sehingga tidak ada CSRF
    r = await call({ ...master, csrf: '' }, 'PUT', '/api/admin/settings', { priceDtf: 1 });
    check('tanpa token CSRF ditolak', r.status === 403, r);
  }

  console.log('# Akun per peran');
  const roles = [['MGR', 'manager'], ['SPV', 'spv'], ['CS', 'cs'], ['CRM', 'crm'], ['STH', 'store'], ['STH2', 'store'], ['OPR', 'op'], ['QC1', 'qc'], ['GDG', 'gudang'], ['FAT', 'fat']];
  const C = {};
  const U = (k) => (k.length < 3 ? k + '01' : k); // kode pengguna minimal 3 karakter
  for (const [code, role] of roles) {
    r = await call(master, 'POST', '/api/admin/users', { code: U(code), name: 'Uji ' + code, role, store: role === 'store' ? 'Toko ' + code : undefined, password: PW });
    check('buat akun ' + code, r.status === 201, r);
    C[code] = client();
  }
  r = await login(C.CS, U('CS'), PW);
  check('password awal wajib diganti', r.data?.must_change_password === true, r);
  check('akses diblokir sebelum ganti password', (await call(C.CS, 'GET', '/api/state')).status === 403);
  for (const [code] of roles) {
    await login(C[code], U(code), PW);
    await call(C[code], 'POST', '/api/auth/change-password', { current_password: PW, new_password: PW2 });
    await login(C[code], U(code), PW2);
  }
  check('setelah ganti password data terbuka', (await call(C.CS, 'GET', '/api/state')).status === 200);
  check('CS tidak bisa membuat akun', (await call(C.CS, 'POST', '/api/admin/users', {})).status === 403);
  const state = async (cl) => (await call(cl, 'GET', '/api/state')).data;

  console.log('# Pengaturan dan pelanggan');
  const order = (extra) => ({ request_key: key(), type: 'maklon', service: 'dtfm', source: 'WhatsApp', file_ref: 'a.cdr', meter: 10, ...extra });
  r = await call(C.CRM, 'POST', '/api/customers/import', { rows: [{ code: 'tk-0001', name: 'Konveksi Uji', wa: '0811' }, { code: 'TK-0002', name: 'Jersey Uji', wa: '0812' }] });
  check('CRM mengimpor pelanggan terdaftar', r.status === 201 && r.data.added === 2, r);
  r = await call(C.CRM, 'POST', '/api/customers/import', { rows: [{ code: 'TK-0001', name: 'Dobel', wa: '1' }] });
  check('impor ulang tidak menggandakan', r.data.added === 0 && r.data.skipped === 1, r);
  r = await call(C.CS, 'POST', '/api/orders', order({ service: 'sub', width: 'priceSub160', customer_code: 'TK-0002' }));
  check('order sublim ditolak selama harga belum diatur', r.status === 400 && /belum diatur/.test(r.data.error), r);
  check('CS tidak bisa mengubah harga', (await call(C.CS, 'PUT', '/api/admin/settings', { priceDtf: 1 })).status === 403);
  r = await call(master, 'PUT', '/api/admin/settings', { priceSub160: 26000, normSubPrint: 60, normPress: null });
  check('master mengatur harga dan norma sublim', r.status === 200, r);

  console.log('# DTF: input CS -> cek file -> lunas -> antrian');
  const body = order({ customer_code: 'TK-0001', total: 1, price: 1 });
  r = await call(C.CS, 'POST', '/api/orders', body);
  check('CS input order, harga dihitung server (10 m = 230.000)', r.status === 201 && r.data.total === 230000, r);
  const A = r.data.id, trackA = r.data.track_code;
  r = await call(C.CS, 'POST', '/api/orders', body);
  check('kirim ulang tidak membuat order ganda', r.data.duplicate === true && r.data.id === A, r);
  check('FAT tidak bisa input order', (await call(C.FAT, 'POST', '/api/orders', order({ customer_code: 'TK-0001' }))).status === 403);
  const get = async (id, cl = master) => (await state(cl)).orders.find((o) => o.dbId === id);
  const pay = (cl, id, amount, extra = {}) => call(cl, 'POST', `/api/orders/${id}/payments`, { amount, method: 'Transfer', request_key: key(), ...extra });
  // Selesai cetak DTF masuk curing dulu; uji lama langsung menekan Selesai curing agar order menunggu QC. postRaw untuk menguji curing sendiri.
  const postRaw = (cl, id, path, b = {}) => call(cl, 'POST', `/api/orders/${id}/${path}`, b);
  const post = async (cl, id, path, b = {}) => {
    const r = await postRaw(cl, id, path, b);
    if (path === 'finish' && r.status === 200 && r.data.next === 'curing') {
      const c = await postRaw(cl, id, 'cure');
      if (c.status !== 200) throw new Error('Selesai curing gagal: ' + JSON.stringify(c.data));
    }
    return r;
  };
  check('status awal menunggu pelunasan (tanpa cek file)', (await get(A)).status === 'bayar');
  check('mulai sebelum lunas ditolak', (await post(C.OPR, A, 'start')).status === 409);
  r = await pay(C.FAT, A, 100000);
  check('FAT mencatat pelunasan; bayar sebagian tetap tertahan', r.status === 201 && r.data.released === false, r);
  check('bayar melebihi sisa ditolak', (await pay(C.FAT, A, 999999)).status === 409);
  const k = key();
  await pay(C.FAT, A, 130000, { request_key: k });
  r = await pay(C.FAT, A, 130000, { request_key: k });
  check('pembayaran tidak tercatat ganda', r.data.duplicate === true, r);
  let o = await get(A);
  check('lunas -> antrian cetak', o.status === 'antrian' && o.pay.reduce((a, p) => a + p.amount, 0) === 230000, o);

  console.log('# QC pagi: foto wajib, NG, persetujuan leader');
  const morning = async (cl, machine, count, labels, ng = false, extra = {}) => {
    const photos = [];
    for (const label of labels) photos.push({ label, key: (await upload(cl, 'qc_photo', 'foto.jpg')).data.key });
    const answers = Array.from({ length: count }, (_, i) => (ng && i === 0 ? 'NG' : 'OK'));
    return call(cl, 'POST', '/api/qc/morning', { machine, answers, photos, ...extra });
  };
  const dtfLabels = ['Nozzle check', 'Test print', 'Hasil press'];
  check('foto wajib', (await morning(C.OPR, 'dtf', 8, ['Nozzle check'])).status === 400);
  check('NG tanpa temuan ditolak', (await morning(C.OPR, 'dtf', 8, dtfLabels, true)).status === 400);
  r = await morning(C.OPR, 'dtf', 8, dtfLabels, true, { note: 'kotor', action: 'dibersihkan' });
  check('laporan NG terkirim', r.status === 201, r);
  let q = (await state(C.SPV)).qcReports.at(-1);
  check('operator tidak bisa menyetujui', (await call(C.OPR, 'POST', `/api/qc/morning/${q.id}/decide`, { decision: 'siap' })).status === 403);
  check('laporan NG tidak dapat disetujui', (await call(C.SPV, 'POST', `/api/qc/morning/${q.id}/decide`, { decision: 'siap' })).status === 409);
  check('SPV menahan produksi', (await call(C.SPV, 'POST', `/api/qc/morning/${q.id}/decide`, { decision: 'tahan', note: 'perbaiki' })).status === 200);
  check('mulai saat ditahan ditolak', (await post(C.OPR, A, 'start')).status === 409);
  check('laporan baru setelah perbaikan', (await morning(C.OPR, 'dtf', 8, dtfLabels)).status === 201);

  console.log('# Setting kecepatan DTF harian');
  {
    const cap = (st) => st.capacity.days.find((d) => d.machine === 'dtf' && d.day !== st.today).capacity;
    let st = await state(C.SPV);
    const before = cap(st);
    check('setting DTF belum dipilih: memakai yang berlaku', st.dtfMode.preset === 1 && st.dtfMode.chosen === false && st.settings.normDtf === 240, st.dtfMode);
    check('CS tidak bisa memilih setting DTF', (await call(C.CS, 'POST', '/api/qc/dtf-mode', { preset: 2 })).status === 403);
    check('setting DTF selain 1 dan 2 ditolak', (await call(C.OPR, 'POST', '/api/qc/dtf-mode', { preset: 3 })).status === 400);
    check('operator memilih Setting 2', (await call(C.OPR, 'POST', '/api/qc/dtf-mode', { preset: 2 })).status === 200);
    st = await state(C.SPV);
    check('Setting 2: 8 menit per meter, kapasitas jadi setengah', st.dtfMode.preset === 2 && st.dtfMode.chosen && st.dtfMode.by === 'OPR' && st.settings.normDtf === 480 && Math.abs(cap(st) - before / 2) < 0.11, [st.dtfMode, cap(st), before]);
    check('master mengubah kecepatan Setting 2: langsung dipakai', (await call(master, 'PUT', '/api/admin/settings', { normDtf2: 420 })).status === 200 && (await state(C.SPV)).settings.normDtf === 420);
    await call(master, 'PUT', '/api/admin/settings', { normDtf2: 480 });
    check('kembali ke Setting 1', (await call(C.SPV, 'POST', '/api/qc/dtf-mode', { preset: 1 })).status === 200 && cap(await state(C.SPV)) === before);
  }

  console.log('# Produksi DTF, QC, kemas, serah terima');
  r = await call(C.CS, 'POST', '/api/orders', order({ customer_code: 'TK-0001', meter: 2 }));
  const B = r.data.id;
  check('nota Moka berspasi ditolak', (await pay(C.FAT, B, r.data.total, { method: 'Tunai', moka_ref: 'NOTA 12' })).status === 400);
  await pay(C.FAT, B, r.data.total, { method: 'Tunai', moka_ref: ' sdp-0012 ' });
  check('nomor nota Moka tersimpan', (await get(B)).pay[0].moka === 'SDP-0012');
  {
    // Moka: nota DTF ditarik (tiruan API: test/moka-fixture.mjs), order dibuat otomatis, CS melengkapi file lalu klik lunas.
    let mk = (await state(C.CS)).moka;
    check('operator tidak bisa menarik nota Moka', (await call(C.OPR, 'POST', '/api/moka/sync', {})).status === 403);
    if (!mk.configured) check('Moka belum diatur', (await call(C.CS, 'POST', '/api/moka/sync', {})).status === 409);
    if (SHEETS) await fetch(BASE + '/__props', { method: 'POST', body: JSON.stringify({ MOKA_ACCESS_TOKEN: 'kedaluwarsa', MOKA_REFRESH_TOKEN: 'segarkan', MOKA_CLIENT_ID: 'id', MOKA_CLIENT_SECRET: 'rahasia', MOKA_OUTLET_IDS: '1', MOKA_AUTO_ORDER: '1' }) });
    if (SHEETS || mk.configured) {
      r = await call(C.CS, 'POST', '/api/moka/sync', {});
      check('tarik nota Moka: hanya nota DTF, order dibuat otomatis' + (SHEETS ? ', token diperpanjang' : ''), r.status === 200 && r.data.added === 3 && r.data.seen === 4 && r.data.orders === 3 && r.data.settled === 0, r);
      let st = await state(C.CS);
      mk = st.moka;
      const n1 = mk.notes.find((n) => n.no === 'INVUJI001');
      check('nota Moka hanya berisi baris DTF', mk.configured && mk.autoOrder && n1 && n1.dtf === 46000 && n1.items.length === 1 && n1.outlet === 'OUTLET UJI' && n1.paid && !mk.notes.some((n) => n.no === 'INVUJIKAOS') && !mk.notes.find((n) => n.no === 'INVUJI002').paid);
      const o1 = st.orders.find((o) => o.mokaRef === 'INVUJI001'), o2 = st.orders.find((o) => o.mokaRef === 'INVUJI002'), o3 = st.orders.find((o) => o.mokaRef === 'INVUJI003');
      check('order maklon dari Moka: qty dalam cm (200 = 2 m), isi otomatis nama file = customer nota, 1 file, area print = meter', o1 && o1.source === 'Moka' && o1.type === 'maklon' && o1.status === 'bayar' && o1.total === 46000 && o1.meter === 2 && o1.file === 'MK01 Uji' && o1.files === 1 && o1.filmM === 2 && /^SDP-\d{6}-\d{3,}$/.test(o1.id), o1);
      check('order retail dari Moka: ukuran DTF A, customer cocok lewat kode', o2 && o2.type === 'retail' && o2.items[0].name === 'DTF A' && o2.items[0].qty === 5 && o2.custCode === 'TK-0001' && o2.total === 50000, o2);
      check('customer Moka yang tidak ada di database tetap tercatat', o3 && o3.customer === 'Pelanggan Baru Moka' && o3.custCode === null && o3.meter === 1.5 && o3.file === 'Pelanggan Baru Moka');
      r = await pay(C.CS, o1.dbId, o1.total, { moka_ref: 'invuji001' });
      check('CS klik lunas: order Moka langsung masuk antrian cetak', r.status === 201 && r.data.released === true && (await get(o1.dbId)).status === 'antrian', r);
      check('Operator tidak bisa melengkapi order Moka', (await post(C.OPR, o1.dbId, 'complete', { file_ref: 'x.pdf' })).status === 403);
      check('order biasa tidak bisa dilengkapi', (await post(C.CS, B, 'complete', { file_ref: 'x.pdf' })).status === 409);
      check('order Moka maklon: area desain mengikuti nota, tidak bisa diubah', (await post(C.CS, o1.dbId, 'complete', { file_ref: 'y.pdf', design_m: 3 })).status === 400);
      r = await post(C.CS, o1.dbId, 'complete', { file_ref: 'MK01 Uji', deadline: '2026-12-31' });
      check('order Moka yang sudah terisi otomatis tetap bisa diubah sebelum cetak (area print tidak berubah)', r.status === 200 && (await get(o1.dbId)).filmM === 2, r);
      check('item Moka tersambung ke SKU SDPHUB', o1.items[0].sku === 'SDP-DTF-MKL-CM' && o2.items[0].sku === 'SDP-DTF-FG-A', [o1.items, o2.items]);
      check('order Moka lain: CS klik lunas, masuk antrian', (await pay(C.CS, o3.dbId, o3.total)).data?.released === true && (await get(o3.dbId)).status === 'antrian');
      mk = (await state(C.FAT)).moka;
      check('nota Moka tercocokkan', mk.notes.find((n) => n.no === 'INVUJI001').matched === true && mk.notes.find((n) => n.no === 'INVUJI002').matched === false);
      r = await call(C.FAT, 'POST', '/api/moka/sync', {});
      check('tarik ulang tidak menggandakan nota dan order', r.status === 200 && r.data.added === 0 && r.data.orders === 0 && (await state(C.FAT)).moka.notes.length === 3 && (await state(master)).orders.filter((o) => o.source === 'Moka').length === 3, r);
      if (SHEETS) {
        // Putaran kedua: nota direfund, qty nota diubah, item "(int)" tanpa SKU, ukuran tidak dikenal, bahan baku di nota.
        await fetch(BASE + '/__props', { method: 'POST', body: JSON.stringify({ MOKA_ACCESS_TOKEN: 'uji-moka-2' }) });
        r = await call(C.CS, 'POST', '/api/moka/sync', {});
        check('tarik ulang: 1 order dibatalkan (refund), 1 diperbarui, 3 order baru', r.status === 200 && r.data.cancelled === 1 && r.data.updated === 1 && r.data.orders === 3, r.data);
        st = await state(master);
        const n3 = st.orders.find((o) => o.mokaRef === 'INVUJI003'), n2 = st.orders.find((o) => o.mokaRef === 'INVUJI002');
        const n4 = st.orders.find((o) => o.mokaRef === 'INVUJI004'), n5 = st.orders.find((o) => o.mokaRef === 'INVUJI005');
        check('nota direfund di Moka: order yang belum dicetak dibatalkan', n3.status === 'ditolak' && /REFUND di Moka/.test(n3.note), n3);
        check('qty nota diubah di Moka: order dihitung ulang', n2.items[0].qty === 7 && n2.total === 70000 && n2.meter > o2.meter, n2);
        check('item "(int)" tanpa SKU dicocokkan lewat nama, bahan baku tidak jadi item order', n4 && n4.items.length === 2 && n4.items[0].name === 'DTF A' && n4.items[0].sku === 'SDP-DTF-FG-A' && n4.items[0].meter > 0 && n4.items[1].meter === 0 && /Ukuran item belum dikenal/.test(n4.note), n4);
        const n6 = st.orders.find((o) => o.mokaRef === 'INVUJI006');
        check('MAKLON DTF dari Moka dalam cm: qty 150 = 1,5 m', n6 && n6.meter === 1.5 && n6.filmM === 1.5 && n6.items[0].price === 23000, n6);
        check('ukuran tidak dikenal: area print 0', n5 && n5.filmM === 0 && n5.meter === 0, n5);
        check('area desain 0 ditolak', (await post(C.CS, n5.dbId, 'complete', { file_ref: 'custom.pdf', design_m: 0 })).status === 400);
        r = await post(C.CS, n5.dbId, 'complete', { file_ref: 'custom.pdf', design_m: 0.35 });
        const n5b = await get(n5.dbId);
        check('CS isi area desain: area print ikut terisi', r.status === 200 && n5b.meter === 0.35 && n5b.filmM === 0.35, n5b);
        r = await post(C.CS, n4.dbId, 'complete', { file_ref: 'toko.pdf', design_m: 0.5 });
        check('area desain diisi: tanda ukuran belum dikenal hilang', r.status === 200 && !/Ukuran item belum dikenal/.test((await get(n4.dbId)).note), r);
        const sold = (await state(master)).sold?.['SDP-DTF-FG-A'];
        check('terjual DTF A (pcs) dari order Moka', sold && sold.today === 10 && sold.todayN === 2, sold);
      }
      if (SHEETS) await fetch(BASE + '/__props', { method: 'POST', body: JSON.stringify({ MOKA_ACCESS_TOKEN: null, MOKA_OUTLET_IDS: null, MOKA_SYNCED_AT: null, MOKA_AUTO_ORDER: null }) });
    }
  }
  check('FAT lunas -> langsung antrian (tanpa cek file)', (await get(B)).status === 'antrian');
  const FILM = 'SDP-DTF-FLM-60';
  {
    const sk = (await state(master)).skus;
    const mk = sk.find((k) => k.code === 'SDP-DTF-MKL-CM'), fa = sk.find((k) => k.code === 'SDP-DTF-FG-A'), pr = sk.find((k) => k.code === 'SDP-SUB-FG-PRS');
    check('SKU barang jadi dan jasa Moka tersedia', mk?.kind === 'svc' && mk.unit === 'cm' && mk.name === 'MAKLON DTF' && fa?.kind === 'fg' && fa.unit === 'pcs' && pr?.kind === 'fg' && sk.filter((k) => k.kind === 'rm').length >= 14, sk.filter((k) => k.kind !== 'rm'));
    {
      const sold = (await state(master)).sold?.['SDP-DTF-MKL-CM'];
      check('terjual MAKLON DTF dalam cm (1 m = 100 cm), hari ini = bulan ini', sold && sold.today >= 100 && sold.today === sold.month && sold.todayN >= 1 && Number.isInteger(Math.round(sold.today)), sold);
    }
    check('tambah SKU barang jadi satuan cm', (await call(master, 'POST', '/api/stock/sku', { code: 'SDP-UJI-FG', name: 'DTF UJI', kind: 'fg', machine: 'dtf', unit: 'cm', min: 0 })).status === 201);
    check('jenis SKU bisa diubah di Master SKU', (await call(master, 'PUT', '/api/stock/sku/SDP-UJI-FG', { min: 5, kind: 'svc' })).status === 200 && (await state(master)).skus.find((k) => k.code === 'SDP-UJI-FG').kind === 'svc');
    check('jenis SKU tidak dikenal ditolak', (await call(master, 'POST', '/api/stock/sku', { code: 'SDP-UJI-X', name: 'X', kind: 'lain', machine: 'dtf', unit: 'pcs', min: 0 })).status === 400);
  }
  const skuStock = async (code = FILM) => (await state(master)).skus.find((s) => s.code === code).stock;
  const seedState = await state(master);
  check('Rak A1 berisi 10 bin bawaan', ['A1-01', 'A1-05', 'A1-10'].every((c) => (st0 => st0.bins.some((b) => b.code === c && b.note === 'Rak A1'))(seedState)));
  check('GDG membuat bin', (await call(C.GDG, 'POST', '/api/stock/bin', { code: 'a1.2', note: 'Rak A' })).status === 201);
  check('bin ganda ditolak', (await call(C.GDG, 'POST', '/api/stock/bin', { code: 'A1.2' })).status === 409);
  check('CS tidak mengubah master bin', (await call(C.CS, 'POST', '/api/stock/bin', { code: 'B1' })).status === 403);
  const gr = { request_key: key(), sku: FILM, batch: 'FLM001', rolls: 2, qty: 100, supplier: 'PT Pemasok' };
  r = await call(C.CS, 'POST', '/api/stock/gr', gr);
  check('CS melakukan GR, tiap roll punya ID', r.status === 201 && r.data.lots.join() === 'FLM001-01,FLM001-02', r);
  r = await call(C.CS, 'POST', '/api/stock/gr', gr);
  check('kirim ulang GR tidak menggandakan', r.data.duplicate === true && r.data.lots.length === 2, r);
  check('stok belum tersedia sebelum put away', (await skuStock()) === 0);
  check('pemakaian sebelum put away ditolak', (await call(C.OPR, 'POST', '/api/stock/use', { request_key: key(), lot: 'FLM001-01', produksi: 1 })).status === 409);
  check('bin tak terdaftar ditolak', (await call(C.OPR, 'POST', '/api/stock/putaway', { lot: 'FLM001-01', bin: 'Z9' })).status === 400);
  check('Operator put away', (await call(C.OPR, 'POST', '/api/stock/putaway', { lot: 'FLM001-01', bin: 'A1.2' })).status === 200);
  check('Manager put away', (await call(C.MGR, 'POST', '/api/stock/putaway', { lot: 'FLM001-02', bin: 'A1.2' })).status === 200);
  check('stok tersedia 200 setelah put away', (await skuStock()) === 200);
  // Put away massal: banyak roll dalam satu permintaan, semua atau tidak sama sekali.
  check('SPV menambah SKU tinta uji', (await call(C.SPV, 'POST', '/api/stock/sku', { code: 'INKX01', name: 'Tinta uji massal', machine: 'dtf', unit: 'ml', min: 0 })).status === 201);
  await call(C.CS, 'POST', '/api/stock/gr', { request_key: key(), sku: 'INKX01', batch: 'INKX', rolls: 3, qty: 1000, supplier: 'PT Tinta' });
  await call(C.OPR, 'POST', '/api/stock/putaway', { lot: 'INKX-03', bin: 'A1.2' });
  r = await call(C.OPR, 'POST', '/api/stock/putaway', { lots: ['INKX-01', 'INKX-02', 'INKX-03'], bin: 'A1.2' });
  check('put away massal ditolak utuh bila satu roll sudah di bin itu', r.status === 409 && /INKX-03/.test(r.data.error), r);
  check('roll lain tidak ikut tersimpan', (await skuStock('INKX01')) === 1000);
  check('roll dobel ditolak', (await call(C.OPR, 'POST', '/api/stock/putaway', { lots: ['INKX-01', 'INKX-01'], bin: 'A1.2' })).status === 400);
  r = await call(C.OPR, 'POST', '/api/stock/putaway', { lots: ['INKX-01', 'INKX-02'], bin: 'A1.2' });
  check('put away massal 2 roll satu permintaan', r.status === 200 && r.data.count === 2 && (await skuStock('INKX01')) === 3000, r);
  r = await call(master, 'GET', '/api/state');
  check('state mengumumkan fitur put away massal', r.data.features?.includes('putawayMany'), r.data.features);
  check('SKU yang masih punya stok tidak bisa dijadikan jasa', (await call(master, 'PUT', '/api/stock/sku/' + FILM, { min: 0, kind: 'svc' })).status === 409);
  check('bin berisi tidak bisa dihapus', (await call(C.GDG, 'POST', '/api/stock/bin', { code: 'A1.2', remove: true })).status === 409);
  check('pemakaian melebihi sisa ditolak', (await call(C.GDG, 'POST', '/api/stock/use', { request_key: key(), lot: 'FLM001-02', waste: 500, note: 'x' })).status === 409);
  check('reject tanpa keterangan ditolak', (await call(C.OPR, 'POST', '/api/stock/use', { request_key: key(), lot: 'FLM001-02', reject: 1 })).status === 400);

  r = await call(C.CS, 'POST', '/api/stock/sku', { code: 'KIM001', name: 'Kain Milano', machine: 'cal', unit: 'meter', min: 20 });
  check('CS tidak menambah SKU', r.status === 403, r);
  check('SPV menambah SKU kain', (await call(C.SPV, 'POST', '/api/stock/sku', { code: 'KIM001', name: 'Kain Milano', machine: 'cal', unit: 'meter', min: 20 })).status === 201);
  await call(C.CS, 'POST', '/api/stock/gr', { request_key: key(), sku: 'KIM001', batch: 'rcvkn001', rolls: 1, qty: 200, supplier: 'PT Kain' });
  await call(C.CS, 'POST', '/api/stock/putaway', { lot: 'RCVKN001-01', bin: 'A1.2' });
  const use = { request_key: key(), lot: 'RCVKN001-01', produksi: 99.9, test: 0.1, note: '10 cm untuk test print' };
  r = await call(C.OPR, 'POST', '/api/stock/use', use);
  check('contoh kain: 99,9 produksi + 0,1 test = sisa 100', r.status === 201 && r.data.left === 100 && (await skuStock('KIM001')) === 100, r);
  r = await call(C.OPR, 'POST', '/api/stock/use', use);
  check('kirim ulang pemakaian tidak memotong dua kali', r.data.duplicate === true && (await skuStock('KIM001')) === 100, r);
  check('CS tidak mencatat pemakaian', (await call(C.CS, 'POST', '/api/stock/use', { ...use, request_key: key() })).status === 403);
  check('opname hanya SPV', (await call(C.OPR, 'POST', '/api/stock/adjust', { lot: 'RCVKN001-01', qty: 98, note: 'x' })).status === 403);
  check('SPV opname', (await call(C.SPV, 'POST', '/api/stock/adjust', { lot: 'RCVKN001-01', qty: 98.5, note: 'hitung ulang' })).status === 200 && (await skuStock('KIM001')) === 98.5);
  check('tandai habis', (await call(C.OPR, 'POST', '/api/stock/empty', { lot: 'FLM001-02' })).status === 200 && (await skuStock()) === 100);

  // Adjustment stok: SKU, jumlah (+ / -), alasan. Tercatat "Adjustment" dan masuk Report.
  check('SPV menambah SKU uji adjustment', (await call(C.SPV, 'POST', '/api/stock/sku', { code: 'ADJ001', name: 'Bahan uji adjustment', machine: 'dtf', unit: 'pcs', min: 0 })).status === 201);
  await call(C.CS, 'POST', '/api/stock/gr', { request_key: key(), sku: 'ADJ001', batch: 'adjx1', rolls: 1, qty: 100, supplier: 'PT Uji' });
  await call(C.CS, 'POST', '/api/stock/putaway', { lot: 'ADJX1-01', bin: 'A1.2' });
  const adj = { request_key: key(), sku: 'ADJ001', qty: -0.5, reason: 'Hasil cycle count', note: 'CC uji: fisik 98 m' };
  check('operator tidak bisa adjustment', (await call(C.OPR, 'POST', '/api/stock/adjustment', { ...adj, request_key: key() })).status === 403);
  check('alasan adjustment harus dari daftar', (await call(C.FAT, 'POST', '/api/stock/adjustment', { ...adj, request_key: key(), reason: 'asal' })).status === 400);
  r = await call(C.FAT, 'POST', '/api/stock/adjustment', adj);
  check('FAT adjustment -0,5 m', r.status === 201 && /^ADJ-\d{6}-01$/.test(r.data.no) && (await skuStock('ADJ001')) === 99.5, r);
  check('kirim ulang adjustment tidak dobel', (await call(C.FAT, 'POST', '/api/stock/adjustment', adj)).data?.duplicate === true && (await skuStock('ADJ001')) === 99.5);
  check('adjustment melebihi stok ditolak', (await call(C.SPV, 'POST', '/api/stock/adjustment', { ...adj, request_key: key(), qty: -1000 })).status === 409);
  check('adjustment tambah tanpa bin ditolak', (await call(C.SPV, 'POST', '/api/stock/adjustment', { ...adj, request_key: key(), qty: 5, reason: 'Barang ditemukan' })).status === 400);
  r = await call(C.SPV, 'POST', '/api/stock/adjustment', { ...adj, request_key: key(), qty: 5, reason: 'Barang ditemukan', bin: 'A1.2' });
  check('adjustment tambah: kemasan baru di bin', r.status === 201 && r.data.lots[0].lot === r.data.no + '-01' && (await skuStock('ADJ001')) === 104.5, r);
  r = await call(C.SPV, 'POST', '/api/stock/adjustment', { ...adj, request_key: key(), qty: 1.5, lot: 'ADJX1-01' });
  check('adjustment tambah ke roll terpilih', r.status === 201 && (await skuStock('ADJ001')) === 106, r);
  r = await call(C.SPV, 'POST', '/api/stock/adjustment', { ...adj, request_key: key(), qty: -106, reason: 'Barang hilang' });
  check('adjustment minus dari yang tertua sampai habis', r.status === 201 && r.data.lots.map((x) => x.lot).join() === 'ADJX1-01,' + r.data.no.slice(0, -2) + '02-01' && (await skuStock('ADJ001')) === 0, r);
  const stAdj = await state(master);
  check('riwayat adjustment di state', stAdj.adjustments?.length === 5 && stAdj.adjustments[4].qty === -0.5 && stAdj.features.includes('adjustment'), stAdj.adjustments);
  r = await call(master, 'POST', '/api/report', { from: stAdj.today, to: stAdj.today });
  check('Report memuat adjustment, bukan sebagai pemakaian', r.status === 200 && r.data.adjust.filter((x) => x.type === 'Adjustment').length === 5 && !r.data.usage.some((x) => x.type === 'Adjustment' || x.type === 'Opname'), r.data?.adjust);

  // GR: isi per kemasan dari Master SKU, No GR otomatis, Keterangan, koreksi isi GR.
  const INK = 'SDP-DTF-INK-WH';
  check('isi standar tinta 1000 ml per botol', (await state(master)).skus.find((k) => k.code === INK).pack === 1000);
  check('isi per kemasan bisa diubah di Master SKU', (await call(C.SPV, 'PUT', '/api/stock/sku/KIM001', { min: 20, pack: 50 })).status === 200 && (await state(master)).skus.find((k) => k.code === 'KIM001').pack === 50);
  check('isi per kemasan bisa dikosongkan', (await call(C.SPV, 'PUT', '/api/stock/sku/KIM001', { min: 20, pack: null })).status === 200 && !(await state(master)).skus.find((k) => k.code === 'KIM001').pack);
  check('isi per kemasan negatif ditolak', (await call(C.SPV, 'PUT', '/api/stock/sku/KIM001', { min: 20, pack: -1 })).status === 400);
  r = await call(C.CS, 'POST', '/api/stock/gr', { request_key: key(), sku: INK, rolls: 2, qty: 2000, supplier: 'PT Tinta', doc_no: 'SJ 0123 · diterima Andi' });
  const grNo = r.data?.batch;
  check('No GR otomatis GRRM + tanggal + urutan', r.status === 201 && /^GRRM\d{6}-01$/.test(grNo) && r.data.lots.join() === grNo + '-01,' + grNo + '-02', r);
  r = await call(C.CS, 'POST', '/api/stock/gr', { request_key: key(), sku: INK, rolls: 1, qty: 1000, supplier: 'PT Tinta', batch: '' });
  check('No GR otomatis berikutnya urut', r.status === 201 && r.data.batch === grNo.slice(0, -2) + '02', r);
  let grSt = await state(master);
  const grLine = grSt.ledger.find((l) => l.lot === grNo + '-01' && l.type === 'GR');
  check('kartu stok GR: ref No GR, keterangan tercatat', grLine && grLine.ref === grNo && grLine.note.includes('SJ 0123 · diterima Andi'), grLine);
  check('Operator tidak mengoreksi GR milik orang lain', (await call(C.OPR, 'POST', '/api/stock/fix', { lots: [grNo + '-01'], qty: 1000, note: 'salah ketik' })).status === 403);
  check('koreksi tanpa alasan ditolak', (await call(C.CS, 'POST', '/api/stock/fix', { lots: [grNo + '-01'], qty: 1000 })).status === 400);
  check('penerima mengoreksi GR miliknya', (await call(C.CS, 'POST', '/api/stock/fix', { lots: [grNo + '-01'], qty: 1000, note: 'salah ketik' })).status === 200);
  r = await call(C.GDG, 'POST', '/api/stock/fix', { lots: [grNo + '-01', grNo + '-02'], qty: 1000, note: 'salah ketik' });
  check('koreksi semua-atau-tidak: satu sudah benar, semua ditolak', r.status === 409, r);
  r = await call(C.GDG, 'POST', '/api/stock/fix', { lots: [grNo + '-02'], qty: 1000, note: 'salah ketik, seharusnya 1000 ml' });
  grSt = await state(master);
  const fixed = grSt.lots.find((l) => l.lot === grNo + '-02'), fixLine = grSt.ledger.find((l) => l.lot === grNo + '-02' && l.type === 'Koreksi GR');
  check('Gudang koreksi isi 2000 ke 1000 ml', r.status === 200 && r.data.fixed === 1 && fixed.initial === 1000 && fixed.left === 1000, { r, fixed });
  check('koreksi tercatat di kartu stok', fixLine && fixLine.qty === -1000 && fixLine.ref === grNo && fixLine.note.includes('2000 ke 1000'), fixLine);
  await call(C.GDG, 'POST', '/api/stock/putaway', { lot: grNo + '-02', bin: 'A1-01' });
  await call(C.OPR, 'POST', '/api/stock/use', { request_key: key(), lot: grNo + '-02', produksi: 900 });
  check('koreksi di bawah yang sudah terpakai ditolak', (await call(C.SPV, 'POST', '/api/stock/fix', { lots: [grNo + '-02'], qty: 500, note: 'x' })).status === 409);
  check('koreksi setelah terpakai menggeser sisa', (await call(C.SPV, 'POST', '/api/stock/fix', { lots: [grNo + '-02'], qty: 950, note: 'ditimbang' })).status === 200 && (await state(master)).lots.find((l) => l.lot === grNo + '-02').left === 50 && (await skuStock(INK)) === 50);
  const kain = (await state(C.OPR)).ledger.filter((l) => l.lot === 'RCVKN001-01').map((l) => l.type).reverse().join();
  check('kartu stok lengkap per roll', kain === 'GR,Put away,Produksi,Test print,Opname', kain);
  r = await post(C.OPR, B === 0 ? B : A, 'start');
  check('operator memulai cetak, dengan peringatan bahan yang belum siap', r.status === 200 && Array.isArray(r.data.warn) && (r.data.stage !== 'dtf' || r.data.warn.some((w) => /Pakai per m belum diisi/.test(w))), r.data);
  check('QC pagi yang belum disetujui tidak menahan produksi', (await state(C.SPV)).qcReports.at(-1).status === 'menunggu');
  {
    const row = (await state(C.SPV)).capacity.board.find((d) => d.machine === 'dtf' && d.today);
    check('papan kapasitas: mesin terbaca mencetak begitu order dimulai', !row || (row.first !== undefined && row.lost !== undefined), row);
  }
  q = (await state(C.SPV)).qcReports.at(-1);
  await call(C.SPV, 'POST', `/api/qc/morning/${q.id}/decide`, { decision: 'siap' });
  r = await post(C.OPR, B, 'start');
  check('satu mesin satu order', r.status === 409 && /Mesin/.test(r.data.error), r);
  const plan = (await state(C.OPR)).materials;
  const needA = plan.needs.find((n) => n.id === A && n.stage === 'dtf');
  // 10 m order DTF maklon, 1 file: film = 10 + (1 x 2 cm spasi + 2 cm nama customer) / 100 = 10,04 m.
  check('roll direkomendasikan untuk order berjalan', needA.picks.length === 1 && needA.picks[0].lot === 'FLM001-01' && needA.picks[0].take === 10.04 && needA.picks[0].bin === 'A1.2' && needA.short === 0, needA);
  check('bahan terbooking dihitung', plan.booked['SDP-DTF-FLM-60'] >= 12, plan.booked);
  check('selesai tanpa catatan roll ditolak', (await post(C.OPR, A, 'finish', { temp: 140, seconds: 70 })).status === 400);
  check('roll bahan lain ditolak', (await post(C.OPR, A, 'finish', { temp: 140, seconds: 70, materials: [{ lot: 'RCVKN001-01', produksi: 10 }] })).status === 400);
  check('pemakaian melebihi sisa ditolak saat selesai', (await post(C.OPR, A, 'finish', { temp: 140, seconds: 70, materials: [{ lot: 'FLM001-01', produksi: 900 }] })).status === 409);
  check('order tetap berjalan setelah ditolak', (await get(A)).status === 'produksi' && (await skuStock()) === 100);
  r = await post(C.OPR, A, 'finish', { temp: 140, seconds: 70, materials: [{ lot: 'FLM001-01', produksi: 10, test: 0.5 }] });
  check('selesai cetak, roll terpotong, lalu curing (uji menekan Selesai curing) dan QC', r.status === 200 && r.data.next === 'curing' && r.data.rolls === 1 && (await skuStock()) === 89.5 && (await get(A)).status === 'qc', r);
  const orderA = (await get(A)).id;
  check('kartu stok mencatat nomor order', (await state(C.OPR)).ledger.filter((l) => l.ref === orderA).length === 2);
  check('order tidak dikenal ditolak', (await call(C.OPR, 'POST', '/api/stock/use', { request_key: key(), lot: 'FLM001-01', produksi: 1, order_no: 'SDP-X' })).status === 400);
  check('kemas sebelum QC ditolak', (await post(C.OPR, A, 'pack')).status === 409);
  check('QC lolos butuh semua butir', (await post(C.QC1, A, 'qc', { pass: true, checks: [true] })).status === 400);
  check('petugas QC meloloskan', (await post(C.QC1, A, 'qc', { pass: true, checks: [true, true, true, true, true] })).status === 200);
  check('operator mengemas', (await post(C.OPR, A, 'pack')).status === 200);
  check('serah terima butuh nama penerima', (await post(C.GDG, A, 'handover', {})).status === 400);
  r = await post(C.GDG, A, 'handover', { receiver: 'Budi' });
  check('gudang menyerahkan dan mendapat nomor Goods Issue', r.status === 200 && /^GI-\d{6}-001$/.test(r.data.gi_no), r);
  const giA = r.data.gi_no;
  check('status selesai', (await get(A)).status === 'selesai');

  console.log('# Sublim: revisi, print, press, reject, cetak ulang');
  const art = (await upload(C.CS, 'artwork', 'desain.pdf')).data.key;
  check('order sublim wajib memilih kain', (await call(C.CS, 'POST', '/api/orders', order({ service: 'sub', width: 'priceSub160', meter: 20, customer_code: 'TK-0002' }))).status === 400);
  r = await call(C.CS, 'POST', '/api/capacity/check', { service: 'sub', width: 'priceSub160', meter: 500, fabric_sku: 'KIM001', deadline: new Date(Date.now() + 20 * 864e5).toISOString().slice(0, 10) });
  check('cek kapasitas memperingatkan bahan kurang', r.data.materials.some((m) => m.stage === 'cal' && m.free < m.need), r);
  r = await call(C.CS, 'POST', '/api/orders', order({ service: 'sub', width: 'priceSub160', meter: 20, customer_code: 'TK-0002', file_key: art, fabric_sku: 'KIM001' }));
  check('order sublim dengan berkas unggahan', r.status === 201 && r.data.total === 520000, r);
  const S1 = r.data.id;
  await pay(C.FAT, S1, r.data.total, { method: 'QRIS' });
  check('operator mengunduh berkas', (await call(C.OPR, 'GET', '/api/files/' + art, undefined, { raw: true })).status === 200);
  check('FAT tidak bisa mengunduh artwork', (await call(C.FAT, 'GET', '/api/files/' + art)).status === 404);
  check('sublim lunas -> antrian tanpa cek file', (await get(S1)).status === 'antrian');
  for (const [machine, count, labels] of [['subp', 4, ['Nozzle check / test print']], ['cal', 3, ['Hasil press']]]) {
    await morning(C.OPR, machine, count, labels);
    q = (await state(C.SPV)).qcReports.at(-1);
    check('QC pagi ' + machine + ' disetujui', (await call(C.SPV, 'POST', `/api/qc/morning/${q.id}/decide`, { decision: 'siap' })).status === 200);
  }
  await post(C.OPR, S1, 'start');
  r = await post(C.OPR, S1, 'finish');
  check('print selesai lanjut press', r.data.next === 'press' && (await get(S1)).stage === 'cal', r);
  await post(C.OPR, S1, 'start');
  check('press butuh suhu dan waktu', (await post(C.OPR, S1, 'finish', {})).status === 400);
  check('press wajib mencatat kain', (await post(C.OPR, S1, 'finish', { temp: 200, seconds: 40 })).status === 400);
  await post(C.OPR, S1, 'finish', { temp: 200, seconds: 40, materials: [{ lot: 'RCVKN001-01', produksi: 20 }] });
  check('reject melebihi hasil ditolak', (await post(C.OPR, S1, 'qc', { pass: false, reject_m: 99 })).status === 400);
  await post(C.OPR, S1, 'qc', { pass: false, reject_m: 3 });
  o = await get(S1);
  check('reject: antri cetak ulang 3 m dari tahap print', o.status === 'antrian' && o.stage === 'subp' && o.reworkM === 3, o);
  for (const [p, b] of [['start'], ['finish'], ['start'], ['finish', { temp: 200, seconds: 40, materials: [{ lot: 'RCVKN001-01', produksi: 3 }] }]]) await post(C.OPR, S1, p, b);
  check('kain terpotong 20 + 3 meter', (await skuStock('KIM001')) === 75.5);
  await post(C.OPR, S1, 'qc', { pass: true, checks: [true, true, true, true, true] });
  await post(C.OPR, S1, 'pack');
  r = await post(C.CS, S1, 'handover', { receiver: 'Andi' });
  check('nomor Goods Issue berurutan per hari', r.status === 200 && /^GI-\d{6}-002$/.test(r.data.gi_no) && (await get(S1)).giNo === r.data.gi_no && (await get(A)).giNo === giA, r);
  check('sublim selesai setelah cetak ulang', (await get(S1)).status === 'selesai');
  check('Log QC tercatat', (await state(C.SPV)).loss.some((l) => l.type === 'Reject' && /3 m/.test(l.reason)));

  console.log('# Customer baru tanpa verifikasi, resi, dan jam deadline');
  const wita = (ms) => new Date(ms + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
  const soon = wita(Date.now() + 5 * 864e5);
  r = await call(C.CS, 'POST', '/api/orders', order({ name: 'Brand Baru', wa: '0899', deadline: soon }));
  const N = r.data.id, resi = r.data.track_code;
  await pay(C.FAT, N, r.data.total);
  check('order customer baru dibuat', r.status === 201, r);
  check('resi otomatis berformat RS-XXXXX-XXXXX', /^RS-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/.test(resi), resi);
  check('jam deadline tersimpan', (await get(N)).deadline === soon);
  for (const bad of ['2026-11-27 25:00', '27/11/2026', '2026-11-27 12']) {
    check('deadline tidak valid ditolak: ' + bad, (await call(C.CS, 'POST', '/api/orders', order({ customer_code: 'TK-0001', deadline: bad }))).status === 400);
  }
  check('customer baru langsung masuk antrian setelah lunas', (await get(N)).status === 'antrian');
  check('customer baru berstatus aktif', (await call(C.CRM, 'POST', '/api/customers/search', { q: 'brand baru' })).data.rows[0].active === 1);
  r = await call(anon, 'GET', '/api/public/track/' + resi.toLowerCase());
  check('lacak dengan resi, huruf kecil diterima', r.status === 200 && r.data.status === 'antrian', r);
  check('resi acak lain 404', (await call(anon, 'GET', '/api/public/track/RS-00000-00000')).status === 404);
  check('versi server dikirim', (await state(C.CS)).api === 32);

  console.log('# Kapasitas produksi');
  let cap = (await state(C.CS)).capacity;
  const first = cap.days.find((d) => d.machine === 'dtf');
  check('jadwal 7 hari kerja, 155,3 m per hari penuh', cap.days.filter((d) => d.machine === 'dtf').length === 7 && cap.days.some((d) => d.machine === 'dtf' && d.capacity === 155.3), first);
  const ask = { service: 'dtfm', meter: 5 };
  r = await call(C.CS, 'POST', '/api/capacity/check', { ...ask, deadline: soon });
  check('cek kapasitas: muat sebelum deadline', r.status === 200 && r.data.fits === true && r.data.ready > Date.now(), r);
  r = await call(C.CS, 'POST', '/api/capacity/check', { service: 'dtfm', meter: 900, deadline: wita(Date.now() + 864e5) });
  check('cek kapasitas: 900 m besok tidak muat, ada saran jadwal', r.data.fits === false && /^\d{4}-\d\d-\d\d \d\d:(00|30)$/.test(r.data.suggest), r);
  const suggest = r.data.suggest;
  r = await call(C.CS, 'POST', '/api/orders', order({ customer_code: 'TK-0001', meter: 900, deadline: wita(Date.now() + 864e5) }));
  check('server menolak order melebihi kapasitas', r.status === 409 && /Kapasitas tidak cukup/.test(r.data.error), r);
  r = await call(C.CS, 'POST', '/api/capacity/check', { service: 'dtfm', meter: 900, deadline: suggest });
  check('jadwal saran diterima', r.data.fits === true, r);
  check('FAT tidak bisa cek kapasitas', (await call(C.FAT, 'POST', '/api/capacity/check', ask)).status === 403);
  check('loss sales ditolak bila kapasitas masih ada', (await call(C.CS, 'POST', '/api/capacity/loss', { ...ask, deadline: soon, name: 'X' })).status === 400);
  r = await call(C.CS, 'POST', '/api/capacity/loss', { service: 'dtfm', meter: 900, deadline: wita(Date.now() + 864e5), name: 'Konveksi Penuh' });
  check('loss sales kapasitas tercatat tanpa order', r.status === 201 && (await state(C.SPV)).loss.some((l) => l.id === '-' && l.value === 900 * 23000 && /Kapasitas penuh: Konveksi Penuh/.test(l.reason)), r);
  const lemburDay = soon.slice(0, 10);
  const capOf = async () => (await state(C.SPV)).capacity.days.find((d) => d.machine === 'dtf' && d.day === lemburDay)?.capacity ?? 0;
  const capBefore = await capOf();
  check('CS tidak bisa menambah lembur', (await call(C.CS, 'POST', '/api/capacity/overtime', { day: lemburDay, start: '21:30', end: '23:00', reason: 'x' })).status === 403);
  check('jam lembur terbalik ditolak', (await call(C.SPV, 'POST', '/api/capacity/overtime', { day: lemburDay, start: '23:00', end: '21:30', reason: 'x' })).status === 400);
  check('SPV menambah lembur', (await call(C.SPV, 'POST', '/api/capacity/overtime', { day: lemburDay, start: '21:00', end: '23:00', reason: 'order besar' })).status === 200);
  const after = await capOf();
  check('lembur menambah kapasitas tanpa hitung dobel', after > capBefore, { capBefore, after });
  await call(C.SPV, 'POST', '/api/capacity/overtime', { day: lemburDay, remove: true });
  check('lembur dihapus', (await capOf()) === capBefore);
  check('jam produksi salah ditolak', (await call(master, 'PUT', '/api/admin/settings', { work_blocks: '13:00-12:00' })).status === 400);
  check('persen kapasitas di atas 100 ditolak', (await call(master, 'PUT', '/api/admin/settings', { capPct: 120 })).status === 400);

  console.log('# Margin PET film');
  r = await call(C.CS, 'POST', '/api/capacity/check', { service: 'dtfm', meter: 1, files: 3 });
  check('film = meter + spasi per file + nama customer (1 m, 3 file = 1,08 m)', r.status === 200 && r.data.meter === 1 && r.data.files === 3 && r.data.film === 1.08 && r.data.materials[0].need === 1.08, r.data);
  r = await call(C.CS, 'POST', '/api/capacity/check', { service: 'dtfm', meter: 1 });
  check('jumlah file kosong dihitung 1 untuk maklon', r.data.files === 1 && r.data.film === 1.04, r.data);
  r = await call(C.CS, 'POST', '/api/capacity/check', { service: 'sub', width: 'priceSub160', meter: 1, fabric_sku: 'KIM001', files: 3 });
  check('sublim tanpa margin film', r.data.film === 1, r.data);
  check('jumlah file tidak valid ditolak', (await call(C.CS, 'POST', '/api/capacity/check', { service: 'dtfm', meter: 1, files: 0 })).status === 400);
  check('margin film negatif ditolak', (await call(master, 'PUT', '/api/admin/settings', { filmGapCm: -1 })).status === 400);
  check('margin film 0 diterima', (await call(master, 'PUT', '/api/admin/settings', { filmGapCm: 0, filmNameCm: 3 })).status === 200);
  r = await call(C.CS, 'POST', '/api/capacity/check', { service: 'dtfm', meter: 1, files: 5 });
  check('margin film mengikuti Pengaturan', r.data.film === 1.03, r.data);
  await call(master, 'PUT', '/api/admin/settings', { filmGapCm: null, filmNameCm: null });
  r = await call(C.CS, 'POST', '/api/capacity/check', { service: 'dtfm', meter: 1, files: 1 });
  check('margin film kosong kembali ke 2 cm + 2 cm', r.data.film === 1.04, r.data);

  console.log('# Penolakan dan loss sales');
  r = await call(C.CS, 'POST', '/api/orders', order({ customer_code: 'TK-0001' }));
  await post(C.CS, r.data.id, 'reject', { reason: 'Double input' });
  r = await call(C.CS, 'POST', '/api/orders', order({ customer_code: 'TK-0001' }));
  await post(C.CS, r.data.id, 'reject', { reason: 'Customer batal' });
  const loss = (await state(C.SPV)).loss.filter((l) => l.type === 'Loss Sales' && l.id !== '-' && !/refund nota Moka/.test(l.reason));
  check('double input tidak dihitung loss sales', loss.filter((l) => l.count).length === 1 && loss.length === 2, loss);
  check('order antrian tidak bisa ditolak', (await post(C.CS, B, 'reject', { reason: 'Customer batal' })).status === 409);

  console.log('# Pembatasan data per peran');
  r = await call(C.STH, 'POST', '/api/orders', order({ type: 'retail', service: 'dtfr', qty: { 'DTF C': 12 }, name: 'Pembeli', wa: '0855', source: 'WhatsApp' }));
  check('Store Head input order retail 12 pcs = 276.000', r.status === 201 && r.data.total === 276000, r);
  const T = r.data.id;
  let st = await state(C.STH);
  check('Store Head hanya melihat order miliknya, sumber Toko', st.orders.length === 1 && st.orders[0].source === 'Toko' && st.orders[0].store === 'Toko STH', st.orders);
  check('Store Head lain tidak melihat', (await state(C.STH2)).orders.length === 0);
  check('Operator tidak bisa mengonfirmasi lunas', (await pay(C.OPR, T, 276000)).status === 403);
  check('Store Head tidak bisa mengonfirmasi lunas', (await pay(C.STH, T, 276000)).status === 403);
  check('FAT mengonfirmasi lunas order toko', (await pay(C.FAT, T, 276000)).status === 201);
  st = await state(C.GDG);
  check('gudang tidak menerima nomor telepon', st.orders.every((x) => x.wa === '') && st.users.length === 0);
  st = await state(C.FAT);
  check('FAT melihat pembayaran dan stok untuk Cycle Count, tanpa kartu stok dan pengguna', st.orders.some((x) => x.pay.length) && st.skus.length > 0 && st.ledger.length === 0 && st.users.length === 0);
  check('manager tidak bisa menjalankan produksi', (await post(C.MGR, B, 'start')).status === 403);
  check('manager tidak mencatat pemakaian', (await call(C.MGR, 'POST', '/api/stock/use', { request_key: key(), lot: 'FLM001-01', produksi: 1 })).status === 403);

  console.log('# Hak akses dan sesi');
  check('master mencabut menu produksi operator', (await call(master, 'PUT', '/api/admin/access', { role: 'op', pages: ['qc', 'stok'] })).status === 200);
  check('tindakan ikut dicabut', (await post(C.OPR, B, 'start')).status === 403);
  await call(master, 'DELETE', '/api/admin/access');
  check('dikembalikan: operator bisa lagi', (await post(C.OPR, B, 'start')).status === 200);
  check('menu master tidak bisa diberikan', (await call(master, 'PUT', '/api/admin/access', { role: 'cs', pages: ['pengguna'] })).status === 400);
  const uid = (await state(master)).users.find((u) => u.code === 'OPR').id;
  await call(master, 'PATCH', `/api/admin/users/${uid}`, { active: false });
  check('akun nonaktif: sesi dicabut', (await call(C.OPR, 'GET', '/api/state')).status === 401);

  console.log('# Foto QC');
  const bad = SHEETS
    ? await call(C.QC1, 'POST', '/api/files/upload', { kind: 'qc_photo', file_name: 'a.pdf', content_type: 'application/pdf', data: Buffer.from('x').toString('base64') })
    : await call(C.QC1, 'POST', '/api/files/init', { kind: 'qc_photo', file_name: 'a.pdf', content_type: 'application/pdf', size_bytes: 1 });
  check('foto QC selain gambar ditolak', bad.status === 400, bad);
  if (SHEETS) {
    const send = (cl, kind, mb, type) => call(cl, 'POST', '/api/files/upload', { kind, label: 'Printer DTF Nozzle check', file_name: 'IMG_1.jpg', content_type: type, data: Buffer.alloc(mb * 1048576, 7).toString('base64') });
    r = await send(C.QC1, 'qc_photo', 12, 'image/jpeg');
    check('foto 12 MB diterima utuh', r.status === 201 && r.data.size_bytes === 12 * 1048576 && r.data.drive_id && r.data.shared === true, r.data?.error ?? r.status);
    check('foto di atas 20 MB ditolak', (await send(C.QC1, 'qc_photo', 21, 'image/jpeg')).status === 400);
    check('berkas customer tetap maksimal 8 MB', (await send(C.CS, 'artwork', 9, 'application/pdf')).status === 400);
    const files = await (await fetch(BASE + '/__drive')).json();
    const photo = files.find((f) => f.size === 12 * 1048576);
    check('foto masuk folder QC Pagi per tanggal', /^SDP\/QC Pagi\/\d{4}-\d\d\/\d{4}-\d\d-\d\d$/.test(photo.path) && /^\d{4}-\d\d-\d\d_\d{6}_Printer-DTF-Nozzle-check_QC1\.jpg$/.test(photo.name), photo);
    check('hanya foto QC yang dibagikan lewat tautan', files.every((f) => !!f.shared === f.path.includes('QC Pagi')) && photo.shared === 'LINK/VIEW', files.filter((f) => f.shared).length);
    check('laporan QC membawa tautan Drive', (await state(C.SPV)).qcReports.every((q) => q.photos.every((p) => p.drive)));
  }

  console.log('# Analysis');
  const today = (await state(master)).today;
  const ana = (cl, period, date = today) => call(cl, 'POST', '/api/analytics', { period, date });
  r = await ana(C.MGR, 'day');
  const day = r.data?.current;
  check('manager melihat rekap harian', r.status === 200 && day.summary.orders > 3 && day.summary.value > 0 && day.summary.paid > 0, r);
  check('ketepatan waktu dan lead time dihitung', day.ready.count >= 2 && day.ready.pct !== null && day.ready.leadHours !== null, day.ready);
  check('reject dan pemakaian bahan masuk rekap', day.quality.rejectM === 3 && day.quality.testM >= 0.5 && day.quality.produced >= 30, day.quality);
  check('utilisasi mesin DTF dihitung', day.machines.find((m) => m.machine === 'dtf').meter >= 10, day.machines);
  check('loss sales dikelompokkan', day.loss.reasons.some((x) => x.reason === 'Kapasitas penuh') && day.loss.reasons.some((x) => x.reason === 'Customer batal') && !day.loss.reasons.some((x) => x.reason === 'Double input'), day.loss);
  check('penjualan per layanan cocok dengan total', day.sales.service.reduce((a, x) => a + x.value, 0) === day.summary.value && day.sales.top.length > 0, day.sales);
  for (const p of ['week', 'month', 'year']) {
    r = await ana(C.SPV, p);
    check('rekap ' + p + ' memuat data hari ini', r.status === 200 && r.data.current.summary.orders >= day.summary.orders && r.data.from <= today && r.data.to >= today && r.data.previousTo < r.data.from, r.data?.from);
  }
  const trends = {};
  for (const p of ['day', 'week', 'month', 'year']) trends[p] = (await ana(C.SPV, p)).data;
  check('tren: 14 hari, 7 hari, sebulan, 12 bulan', trends.day.trend.length === 14 && trends.week.trend.length === 7 && trends.month.trend.length >= 28 && trends.year.trend.length === 12, Object.values(trends).map((x) => x.trend?.length));
  for (const p of ['week', 'month', 'year']) check('tren ' + p + ' berjumlah sama dengan ringkasan', trends[p].trend.reduce((a, x) => a + x.value, 0) === trends[p].current.summary.value && trends[p].trend.reduce((a, x) => a + x.paid, 0) === trends[p].current.summary.paid);
  check('tren harian berakhir di tanggal terpilih', trends.day.trend.at(-1).key === today && trends.day.trend.at(-1).value === trends.day.current.summary.value);
  check('FAT boleh melihat Analysis', (await ana(C.FAT, 'month')).status === 200);
  check('CS tidak boleh melihat Analysis', (await ana(C.CS, 'day')).status === 403);
  check('tanggal tidak valid ditolak', (await ana(C.MGR, 'day', '2026-13-45')).status === 400);

  console.log('# KPI dan Report');
  r = await ana(C.MGR, 'month');
  const kpi = r.data.kpi;
  check('8 KPI dengan bobot usulan 100', kpi.items.length === 8 && kpi.weightTotal === 100 && kpi.items.map((i) => i.key).join() === 'revenue,outDtf,outSub,waste,reject,otd,complaint,accuracy', kpi.items.map((i) => i.key));
  const kOf = (k, list = kpi.items) => list.find((i) => i.key === k);
  check('nilai KPI sama dengan ringkasan', kOf('revenue').actual === r.data.current.summary.value && kOf('reject').actual === r.data.current.quality.rejectPct && kOf('otd').actual === r.data.current.ready.pct, kpi.items);
  check('revenue tanpa target = belum diatur, komplain belum ada data', kOf('revenue').status === 'notarget' && kOf('complaint').status === 'nodata' && kOf('reject').target === 2, kpi.items);
  check('tren periode lalu tersedia', Array.isArray(r.data.trendPrevious) && r.data.trendPrevious.length >= 28 && r.data.current.printMinPerM && r.data.current.stock);
  check('bobot/target KPI tidak valid ditolak', (await call(master, 'PUT', '/api/admin/settings', { kpi: { reject: { target: 150, weight: 10 } } })).status === 400 && (await call(master, 'PUT', '/api/admin/settings', { kpi: { asal: { target: 1, weight: 1 } } })).status === 400);
  check('target KPI tersimpan', (await call(master, 'PUT', '/api/admin/settings', { kpi: { revenue: { target: 2600000000, weight: 20 }, reject: { target: 50, weight: 15 } } })).status === 200 && (await state(C.MGR)).kpi.revenue.target === 2600000000);
  r = await ana(C.MGR, 'month');
  check('target bulanan disesuaikan hari kerja, status hijau/merah', kOf('revenue', r.data.kpi.items).target > 0 && kOf('revenue', r.data.kpi.items).target <= 2600000000 && ['ok', 'bad'].includes(kOf('revenue', r.data.kpi.items).status) && kOf('reject', r.data.kpi.items).status === 'ok' && r.data.kpi.score > 0, r.data.kpi.items.slice(0, 5));
  check('catatan tindak lanjut tersimpan', (await call(C.SPV, 'POST', '/api/analytics/note', { period: 'month', date: today, kpi: 'reject', note: 'Cek suhu curing' })).status === 201 && kOf('reject', (await ana(C.MGR, 'month')).data.kpi.items).note?.text === 'Cek suhu curing');
  check('catatan hanya untuk periode itu', kOf('reject', (await ana(C.MGR, 'week')).data.kpi.items).note === null);
  check('CS tidak menulis catatan KPI', (await call(C.CS, 'POST', '/api/analytics/note', { period: 'month', date: today, kpi: 'reject', note: 'x' })).status === 403);
  const rep = (cl, from, to = today) => call(cl, 'POST', '/api/report', { from, to });
  r = await rep(C.MGR, today);
  check('report hari ini: order, pembayaran, reject, bahan', r.status === 200 && r.data.orders.length >= day.summary.orders && r.data.payments.reduce((a, p) => a + p.amount, 0) === day.summary.paid && r.data.rejects.some((x) => x.meter === 3) && r.data.usage.length > 0, r.data && Object.keys(r.data));
  check('report: nilai order sama dengan Analysis', r.data.orders.filter((o) => o.day === today && o.status !== 'ditolak').reduce((a, o) => a + o.total, 0) === day.summary.value);
  check('report rentang > 92 hari ditolak', (await rep(C.MGR, '2020-01-01')).status === 400);
  check('CS tidak membuka report penjualan', (await rep(C.CS, today)).status === 403);
  check('FAT membuka report', (await rep(C.FAT, today)).status === 200);

  console.log('# Database customer');
  const find = async (cl, body = {}) => (await call(cl, 'POST', '/api/customers/search', body)).data;
  const old = '2024-01-05', recent = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  const rows = Array.from({ length: 120 }, (_, i) => ({ name: 'MK01 Toko ' + String(i).padStart(3, '0'), wa: i % 2 ? '6281100000' + String(i).padStart(3, '0') : undefined, city: 'Makassar', since: '2022-03-01', last_visit: i < 100 ? recent : old, visits: i, spending: 1000 * i }));
  r = await call(C.CRM, 'POST', '/api/customers/bulk', { rows });
  check('impor massal 120 customer', r.status === 201 && r.data.added === 120 && r.data.updated === 0, r);
  r = await call(C.CRM, 'POST', '/api/customers/bulk', { rows: [{ name: 'mk01  toko 000', wa: '628999000111', last_visit: old }, { name: 'MK02 Baru', category: 'Konveksi', kind: 'B2B' }] });
  check('impor ulang memperbarui tanpa menggandakan', r.data.added === 1 && r.data.updated === 1, r);
  let list = await find(C.CRM, { q: 'toko 000' });
  check('ID CUS, nomor terisi, kunjungan terbaru dipertahankan', list.total === 1 && /^CUS-\d{5}$/.test(list.rows[0].code) && list.rows[0].wa === '628999000111' && list.rows[0].last_visit === recent && list.rows[0].city === 'Makassar', list.rows[0]);
  list = await find(C.CRM, { status: 'inactive', q: 'mk01' });
  check('tidak aktif bila kunjungan lebih dari 1 tahun', list.total === 20 && list.rows.every((x) => x.active === 0), list.total);
  list = await find(C.CRM, { q: 'mk01', page: 2 });
  check('halaman 50 baris', list.total === 120 && list.rows.length === 20 && list.size === 50, list.rows.length);
  const two = (await find(C.CRM, { q: 'toko 00' })).rows.slice(0, 2).map((x) => x.id);
  check('ubah tipe dan kategori massal', (await call(C.CRM, 'POST', '/api/customers/update', { ids: two, kind: 'B2B', category: 'Sablon' })).status === 200 && (await find(C.CRM, { category: 'Sablon', kind: 'B2B' })).total === 2);
  check('operator tidak membuka database customer', (await call(C.QC1, 'POST', '/api/customers/search', {})).status === 403);
  check('Store Head tidak mengimpor', (await call(C.STH, 'POST', '/api/customers/bulk', { rows: [{ name: 'x' }] })).status === 403);
  check('daftar customer tidak lagi dikirim di state', (await state(C.CS)).customers.length === 0 && (await state(C.CS)).customerCount > 120);
  const vip = (await find(C.CS, { q: 'toko 119' })).rows[0];
  r = await call(C.CS, 'POST', '/api/orders', order({ type: 'retail', customer_code: vip.code }));
  check('order retail memakai customer terdaftar dan membuatnya aktif', r.status === 201 && (await find(C.CS, { q: 'toko 119' })).rows[0].active === 1, r);

  // Input Order: daftar ringkas untuk pencarian di browser, segmen internal/external, sales type, basis harga
  r = await call(C.CS, 'POST', '/api/customers/pick', {});
  const pickRows = r.data.rows.map((x) => Object.fromEntries(r.data.cols.map((k, i) => [k, x[i]])));
  check('daftar ringkas customer untuk Input Order (CS)', r.status === 200 && pickRows.length > 120 && pickRows.some((x) => x.code === vip.code && x.active === 1), r.status);
  check('Store Head juga bisa mencari customer', (await call(C.STH, 'POST', '/api/customers/pick', {})).status === 200);
  check('operator tidak bisa mengambil daftar customer', (await call(C.QC1, 'POST', '/api/customers/pick', {})).status === 403);
  check('nilai segmen tidak dikenal ditolak', (await call(C.CRM, 'POST', '/api/customers/update', { ids: two, segment: 'vip' })).status === 400);
  check('ubah segmen, sales type, basis harga massal', (await call(C.CRM, 'POST', '/api/customers/update', { ids: two, segment: 'internal', sales_type: 'retail', pricing: 'ukuran' })).status === 200);
  list = await find(C.CRM, { segment: 'internal' });
  check('filter internal dan ringkasan', list.total === 2 && list.summary.internal === 2 && list.rows.every((x) => x.sales_type === 'retail' && x.pricing === 'ukuran'), list);
  check('kosong dihitung external', (await find(C.CRM, { segment: 'external', q: 'mk01' })).total === 118);
  r = await call(C.CRM, 'POST', '/api/customers/bulk', { rows: [{ name: 'MK03 Toko Cabang', segment: 'internal', sales_type: 'maklon', pricing: 'meter' }, { name: 'MK02 Baru', pricing: 'salah' }] });
  const cab = (await find(C.CRM, { q: 'mk03' })).rows[0], baru = (await find(C.CRM, { q: 'mk02' })).rows[0];
  check('impor membawa segmen, sales type, basis harga', r.status === 201 && cab?.segment === 'internal' && cab.sales_type === 'maklon' && cab.pricing === 'meter' && baru?.pricing === null, [cab, baru]);
  r = await call(C.CS, 'POST', '/api/customers/pick', {});
  check('daftar ringkas memuat segmen dan basis harga', r.data.rows.some((x) => x[r.data.cols.indexOf('code')] === cab.code && x[r.data.cols.indexOf('segment')] === 'internal' && x[r.data.cols.indexOf('pricing')] === 'meter'));

  // Impor dengan kode sendiri (shipping code toko internal)
  r = await call(C.CRM, 'POST', '/api/customers/bulk', { rows: [{ code: 'upg-01', name: 'TIGALAPANKAOS MAKASSAR', wa: '081342170358', segment: 'internal', category: 'INCITY' }, { code: 'PLW-01', name: 'TIGALAPANKAOS PALU', segment: 'internal', category: 'OUTCITY' }] });
  check('impor toko internal memakai shipping code', r.status === 201 && r.data.added === 2 && (await find(C.CRM, { q: 'upg-01' })).rows[0]?.name === 'TIGALAPANKAOS MAKASSAR', r);
  r = await call(C.CRM, 'POST', '/api/customers/bulk', { rows: [{ code: 'UPG-01', name: 'Tigalapankaos Makassar Pusat', city: 'Makassar' }, { code: 'PLW-01', name: 'MK03 Toko Cabang' }] });
  const upg = (await find(C.CRM, { q: 'upg-01' })).rows;
  check('impor ulang dengan kode yang sama memperbarui, tidak menggandakan', r.data.added === 0 && r.data.updated === 2 && upg.length === 1 && upg[0].city === 'Makassar' && (await find(C.CRM, { q: 'mk03' })).rows[0].code !== 'PLW-01', upg);

  console.log('# Yield PET film');
  const filmAt = async () => (await call(C.MGR, 'POST', '/api/analytics', { period: 'day', date: today })).data.current.film;
  const filmBefore = await filmAt();
  check('film: print bagus, test print, dan yield dihitung', filmBefore.good > 0 && filmBefore.test >= 0.5 && filmBefore.total >= filmBefore.good && filmBefore.yield > 0 && filmBefore.yield <= 100, filmBefore);
  const stockBefore = (await state(master)).skus.find((x) => x.code === 'SDP-DTF-FLM-60').stock;
  r = await call(C.SPV, 'POST', '/api/stock/reclass', { order_no: orderA, type: 'Refund', meter: 2, reason: 'Refund customer' });
  const filmAfter = await filmAt();
  check('refund memindahkan produksi tanpa mengubah stok', r.status === 201 && filmAfter.refund === 2 && filmAfter.good === Math.round((filmBefore.good - 2) * 10) / 10 && filmAfter.total === filmBefore.total && (await state(master)).skus.find((x) => x.code === 'SDP-DTF-FLM-60').stock === stockBefore, { r: r.data, filmAfter });
  check('pindahan melebihi produksi ditolak', (await call(C.SPV, 'POST', '/api/stock/reclass', { order_no: orderA, type: 'Reject', meter: 500, reason: 'x' })).status === 409);
  check('alasan tercatat', filmAfter.reasons.some((x) => x.type === 'Refund' && x.reason === 'Refund customer' && x.meter === 2), filmAfter.reasons);

  console.log('# Laporan Harian');
  const daily = (cl, date = today) => call(cl, 'POST', '/api/daily', { date });
  r = await daily(C.STH);
  const dtf = r.data?.checks?.filter((x) => x.service === 'dtf' && x.result === 'lolos') ?? [];
  check('order lolos QC masuk laporan harian beserta nama customer', r.status === 200 && dtf.some((x) => x.customer === 'Konveksi Uji' && x.by === 'QC1' && [1, 2].includes(x.shift)), r);
  check('reject tercatat dengan meternya', r.data.checks.some((x) => x.result === 'reject' && x.service === 'sub' && x.rejectM === 3), r.data.checks);
  check('QC pagi hari ini masuk laporan', r.data.morning.length >= 3 && r.data.morning.every((q) => q.photos.length >= 1 && (!SHEETS || q.photos.every((p) => p.drive))), r.data.morning.length);
  check('tanpa nomor telepon dan harga', !/0811|230000|"wa"|total/.test(JSON.stringify(r.data)));
  const items = r.data.items;
  const done = items.find((x) => x.order_no === orderA);
  check('order selesai produksi terekap otomatis dengan meter', done && done.meter === 10 && done.finishedAt > 0 && done.result === 'lolos' && done.customer === 'Konveksi Uji', done);
  check('cetak ulang yang lolos tercatat sekali beserta meter reject', items.filter((x) => x.rejectM === 3).length === 1 && items.find((x) => x.rejectM === 3).result === 'lolos', items);
  check('tiap order muncul satu kali', new Set(items.map((x) => x.order_no)).size === items.length);
  check('CS tidak mengirim laporan shift', (await call(C.CS, 'POST', '/api/daily/submit', { date: today, shift: '1', service: 'dtf' })).status === 403);
  check('petugas QC mengirim laporan shift', (await call(C.QC1, 'POST', '/api/daily/submit', { date: today, shift: '1', service: 'dtf', note: 'awal' })).status === 201);
  await call(C.SPV, 'POST', '/api/daily/submit', { date: today, shift: '1', service: 'dtf', note: 'sudah sesuai' });
  r = await daily(C.MGR);
  check('kirim ulang memakai laporan terbaru', r.data.submissions.length === 1 && r.data.submissions[0].note === 'sudah sesuai' && r.data.submissions[0].by === 'SPV', r.data.submissions);
  const ymd = (n) => new Date(Date.parse(today + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  r = await call(C.MGR, 'POST', '/api/daily', { from: ymd(-6), to: today });
  check('rentang 7 hari memuat order hari ini beserta tanggalnya', r.status === 200 && r.data.items.length > 0 && r.data.items.every((x) => x.day === today) && r.data.morning.every((q) => q.day), r.data?.items?.[0]);
  check('rentang terbalik ditolak', (await call(C.MGR, 'POST', '/api/daily', { from: today, to: ymd(-1) })).status === 400);
  check('rentang lebih dari 31 hari ditolak', (await call(C.MGR, 'POST', '/api/daily', { from: ymd(-40), to: today })).status === 400);
  check('tanggal depan ditolak', (await call(C.QC1, 'POST', '/api/daily/submit', { date: '2099-01-01', shift: '1', service: 'dtf' })).status === 400);
  check('gudang tidak melihat laporan harian', (await daily(C.GDG)).status === 403);
  check('jam shift tidak valid ditolak', (await call(master, 'PUT', '/api/admin/settings', { shift2_start: '25:00' })).status === 400);
  await call(master, 'PUT', '/api/admin/settings', { shift2_start: '00:00' });
  check('jam mulai shift 2 mengubah pembagian', (await daily(C.MGR)).data.checks.every((x) => x.shift === 2));
  await call(master, 'PUT', '/api/admin/settings', { shift2_start: '16:30' });
  const extra = [];
  for (const label of ['Nozzle check', 'Test print', 'Hasil press', 'Bukti tambahan 1', 'Label tak dikenal']) extra.push({ label, key: (await upload(C.QC1, 'qc_photo', 'x.jpg')).data.key });
  await call(master, 'DELETE', '/api/manage/qc/' + (await state(master)).qcReports.filter((q) => q.machine === 'dtf').at(-1).id);
  r = await call(C.QC1, 'POST', '/api/qc/morning', { machine: 'dtf', answers: Array(8).fill('OK'), photos: extra });
  const last = (await daily(C.MGR)).data.morning.filter((q) => q.machine === 'dtf').at(-1);
  check('bukti tambahan disimpan, label asing diabaikan', r.status === 201 && last.photos.map((p) => p.label).join() === 'Nozzle check,Test print,Hasil press,Bukti tambahan 1', last?.photos);

  console.log('# Papan kapasitas, geser slot, dan konfirmasi lunas FAT');
  const papan = (await state(C.CS)).capacity;
  check('papan kapasitas: CS melihat kotak per mesin dan hari', Array.isArray(papan.board) && papan.board.some((d) => d.machine === 'dtf' && d.today && d.segs.length) && papan.board.filter((d) => d.machine === 'dtf').length === 7, papan.board?.[0]);
  check('papan kapasitas: sisa dan usulan geser tersedia', papan.board.every((d) => typeof d.free === 'number') && Array.isArray(papan.suggest), papan.suggest);
  check('papan kapasitas tidak dikirim ke gudang dan FAT', (await state(C.GDG)).capacity?.board === undefined && (await state(C.FAT)).capacity?.board === undefined);
  check('papan kapasitas: manager dan SPV melihat', (await state(C.MGR)).capacity.board.length > 0 && (await state(C.SPV)).capacity.board.length > 0);
  const today0 = (await state(C.CS)).today, plus = (n) => new Date(Date.parse(today0) + n * 864e5).toISOString().slice(0, 10);
  const range = (cl, from, n) => call(cl, 'GET', `/api/capacity/board/${from}/${n}`);
  const rg = (await range(C.CS, plus(-10), 31)).data.rows, rd = rg.filter((x) => x.machine === 'dtf');
  check('papan bergulir: 31 tanggal berurutan termasuk hari libur', rd.length === 31 && rd.every((x, i) => x.day === plus(i - 10)) && rd.some((x) => x.closed), rd.map((x) => x.day));
  check('papan bergulir: hari lalu tanpa sisa, hari ini sama dengan papan biasa', rd.slice(0, 10).every((x) => x.past && x.free === 0) && (rd[10].closed || rd[10].segs.length === papan.board.find((x) => x.machine === 'dtf' && x.today).segs.length), rd[10]);
  check('papan bergulir: tanggal jauh tetap tampil', (await range(C.MGR, plus(400), 14)).data.rows.filter((x) => x.machine === 'dtf' && !x.closed && x.free > 0).length >= 11);
  check('papan bergulir: tanggal atau jumlah hari salah ditolak', (await range(C.CS, today0, 63)).status === 400 && (await range(C.CS, '2026-13-45', 7)).status === 400);
  check('papan bergulir: gudang tanpa izin ditolak', (await range(C.GDG, today0, 7)).status === 403);
  check('usulan geser palsu ditolak', (await call(C.CS, 'POST', '/api/capacity/shift', { order_id: 999999, before_id: 999998 })).status === 409);
  check('gudang tidak bisa menggeser slot', (await call(C.GDG, 'POST', '/api/capacity/shift', { order_id: 1, before_id: 2 })).status === 403);
  check('catatan geser slot tidak mengotori daftar loss sales', (await state(C.SPV)).loss.every((l) => l.type !== 'Geser Slot'));
  check('estimasi norma sublim aktif tanpa diatur', Number((await state(master)).settings.normSubPrint) > 0 && Number((await state(master)).settings.normPress) > 0);

  r = await call(C.CS, 'POST', '/api/orders', order({ customer_code: 'TK-0001', meter: 2, paid_method: 'Tunai' }));
  check('order tidak boleh langsung ditandai lunas saat input', r.status === 400, r);
  r = await call(C.CS, 'POST', '/api/orders', order({ customer_code: 'TK-0001', meter: 2, pay_term: 'termin', termin_days: 30 }));
  check('DTF dan Sublim tidak memakai termin', r.status === 400, r);
  r = await call(C.CS, 'POST', '/api/orders', order({ customer_code: 'TK-0001', meter: 2 }));
  const UP = r.data.id, upTotal = r.data.total;
  const upNo = (await get(UP)).id;
  check('belum lunas tetap memakai slot di jadwal', (await get(UP)).status === 'bayar' && (await state(C.CS)).capacity.slots.some((x) => x.order_no === upNo && x.hold === true));
  check('termin tidak tersedia lagi', (await post(C.CS, UP, 'termin', { days: 14 })).status === 404);
  r = await pay(C.CS, UP, upTotal);
  check('CS mengonfirmasi lunas: order masuk antrian', r.status === 201 && r.data.released === true && (await get(UP)).status === 'antrian', r);
  check('slot tidak lagi ditandai belum lunas', (await state(C.CS)).capacity.slots.some((x) => x.order_no === upNo && x.hold === false));
  check('customer B2B baru masuk database sebagai B2B (dropdown)', (await find(C.CS, { q: 'Brand Baru', kind: 'B2B' })).rows.some((x) => x.name === 'Brand Baru'));

  if (SHEETS) {
    console.log('# Unggah berkas besar per potongan (Apps Script)');
    const { randomBytes } = await import('node:crypto');
    const PART = 3 * 1024 * 1024, total = 7 * 1024 * 1024 + 123, blob = randomBytes(total), n = Math.ceil(total / PART);
    let key, last;
    for (let i = 0; i < n; i++) {
      last = await call(C.CS, 'POST', '/api/files/upload-part', { index: i, total_size: total, last: i === n - 1, file_name: 'besar.cdr', content_type: 'application/octet-stream', key, data: blob.subarray(i * PART, Math.min(total, (i + 1) * PART)).toString('base64') });
      if (i === 0) check('potongan pertama diterima', last.status === 201 && !!last.data.key, last);
      key = last.data.key;
    }
    check('berkas 7 MB terunggah per potongan', last.status === 201 && last.data.done === true && last.data.received === total, last);
    const meta = await call(C.SPV, 'GET', '/api/files/' + key);
    check('berkas besar dibaca per potongan oleh Operator', meta.status === 200 && meta.data.parts === 3 && meta.data.size_bytes === total, meta);
    const got = [];
    for (let i = 0; i < meta.data.parts; i++) got.push(Buffer.from((await call(C.SPV, 'GET', '/api/files/' + key + '/part/' + i)).data.data, 'base64'));
    check('isi berkas besar utuh setelah disusun ulang', Buffer.concat(got).equals(blob));
    check('FAT tidak bisa mengunduh berkas besar', (await call(C.FAT, 'GET', '/api/files/' + key)).status === 404);
    check('berkas di atas 50 MB ditolak', (await call(C.CS, 'POST', '/api/files/upload-part', { index: 0, total_size: 60 * 1024 * 1024, file_name: 'x.cdr', data: 'AAAA' })).status === 400);
    check('potongan tidak berurutan ditolak', (await call(C.CS, 'POST', '/api/files/upload-part', { index: 3, total_size: total, key, file_name: 'besar.cdr', data: 'AAAA' })).status === 404);
    r = await call(C.CS, 'POST', '/api/orders', order({ customer_code: 'TK-0001', meter: 1, file_key: key }));
    check('berkas besar bisa dilampirkan ke order', r.status === 201, r);
  }

  console.log('# Lacak publik');
  r = await call(anon, 'GET', '/api/public/track/' + trackA);
  check('lacak tampil', r.status === 200 && r.data.status === 'selesai', r);
  check('tanpa data pribadi, harga, atau internal', !/Konveksi|0811|230000|price|CS|file|a\.cdr/.test(JSON.stringify(r.data)), r.data);
  check('resi salah 404', (await call(anon, 'GET', '/api/public/track/xxxxxxxxxxxxxxxxxxxxxx')).status === 404);
  r = await call(anon, 'GET', '/api/public/info');
  check('harga publik tersedia', r.data.settings.priceDtf === 23000, r.data);
  console.log('# Alur PET film: GR, put away, loading, kegiatan harian, cetak, laporan per batch');
  {
    const film = async (cl, path, b) => call(cl, 'POST', '/api/film/' + path, b);
    const round = (x) => Math.round(x * 1000) / 1000;
    check('GR roll PET film baru', (await call(C.GDG, 'POST', '/api/stock/gr', { request_key: key(), sku: FILM, batch: 'PET1', rolls: 1, qty: 100, supplier: 'PT Film' })).status === 201);
    check('put away roll PET film', (await call(C.GDG, 'POST', '/api/stock/putaway', { lot: 'PET1-01', bin: 'A1.2' })).status === 200);
    check('kegiatan tanpa roll terpasang ditolak', (await film(C.SPV, 'activity', { request_key: key(), kind: 'nozzle' })).status === 409);
    check('CS tidak memasang roll', (await film(C.CS, 'load', { lot: 'PET1-01' })).status === 403);
    check('roll kain tidak bisa dipasang di mesin DTF', (await film(C.SPV, 'load', { lot: 'RCVKN001-01' })).status === 400);
    r = await film(C.SPV, 'load', { lot: 'PET1-01', new_test: true });
    check('loading roll baru memotong test PET film baru 45 cm', r.status === 201 && r.data.left === 99.55, r);
    check('roll lain ditolak selama masih ada roll terpasang', (await film(C.SPV, 'load', { lot: 'FLM001-01' })).status === 409);
    let st = await state(C.SPV);
    check('state: roll terpasang dan potongan bawaan', st.film.loaded?.lot === 'PET1-01' && st.film.loaded.batch === 'PET1' && st.film.defaults.nozzle === 20 && st.film.defaults.end === 45, st.film);
    r = await film(C.SPV, 'activity', { request_key: key(), kind: 'nozzle' });
    check('cek nozzle otomatis 20 cm', r.status === 201 && r.data.cm === 20 && r.data.left === 99.35, r);
    const qcKey = key();
    r = await film(C.SPV, 'activity', { request_key: qcKey, kind: 'qc', cm: 12 });
    check('test print QC dengan cm aktual', r.status === 201 && r.data.cm === 12 && r.data.left === 99.23, r);
    check('kirim ulang kegiatan tidak memotong dua kali', (await film(C.SPV, 'activity', { request_key: qcKey, kind: 'qc', cm: 12 })).data.duplicate === true);
    check('reject tanpa alasan ditolak', (await film(C.SPV, 'activity', { request_key: key(), kind: 'reject', cm: 5 })).status === 400);
    check('reject tanpa cm ditolak', (await film(C.SPV, 'activity', { request_key: key(), kind: 'reject', note: 'x' })).status === 400);
    {
      const doneNo = (await get(A))?.id; // order A sudah selesai: cetak ulang reject 1 cm
      r = await film(C.SPV, 'activity', { request_key: key(), kind: 'reject', cm: 1, note: 'Cetak ulang reject (permintaan customer)', order_no: doneNo });
      check('cetak ulang order yang sudah dicetak dicatat sebagai reject dengan customer order', doneNo && r.status === 201 && r.data.type === 'Reject' && (await state(C.SPV)).ledger.some((l) => l.ref === doneNo && l.type === 'Reject' && /Cetak ulang reject .* · Customer: /.test(l.note)), r);
    }
    check('reject tanpa customer atau order ditolak', (await film(C.SPV, 'activity', { request_key: key(), kind: 'reject', cm: 5, note: 'Tinta meleleh' })).status === 400);
    check('reject 5 cm', (await film(C.SPV, 'activity', { request_key: key(), kind: 'reject', cm: 5, note: 'Tinta meleleh', customer: 'Halo Sablon' })).data.left === 99.17);
    {
      const sp = await state(C.SPV);
      check('reject tercatat dengan penyebab dan customer di kartu stok dan Log QC', sp.ledger.some((l) => l.type === 'Reject' && l.note === 'Tinta meleleh · Customer: Halo Sablon') && sp.loss.some((l) => l.type === 'Reject' && /Tinta meleleh · Customer: Halo Sablon/.test(l.reason)), sp.loss?.slice(0, 2));
    }
    st = await state(C.SPV);
    check('Admin/CS boleh mencatat reject', (await film(C.CS, 'activity', { request_key: key(), kind: 'reject', cm: 1, note: 'uji CS', customer: 'Internal' })).status === 201);
    check('Admin/CS tidak mengembalikan roll ke rak', (await film(C.CS, 'unload', { bin: 'A1.2' })).status === 403);
    check('kegiatan hari ini tercatat', st.film.today['Cek nozzle']?.n === 1 && st.film.today['Cek nozzle'].m === 0.2, st.film.today);
    r = await film(C.SPV, 'activity', { request_key: key(), kind: 'nozzle' });
    check('cek nozzle kedua di hari yang sama butuh konfirmasi', r.status === 409 && /sudah dicatat/.test(r.data.error), r);
    check('cek nozzle lagi setelah konfirmasi', (await film(C.SPV, 'activity', { request_key: key(), kind: 'nozzle', again: true })).data.left === 98.96);
    const pr = st.film.rolls.find((x) => x.lot === 'PET1-01');
    check('state: daftar roll PET film bernomor dengan status', pr?.state === 'terpasang' && pr.no === '01' && pr.inBatch === 1 && st.film.rolls.some((x) => x.lot === 'FLM001-01' && x.state === 'sebagian') && st.film.usedToday > 0, st.film.rolls);

    check('area print lebih kecil dari area desain ditolak', (await call(C.CS, 'POST', '/api/orders', order({ customer_code: 'TK-0001', meter: 2, print_m: 1.5 }))).status === 400);
    r = await call(C.CS, 'POST', '/api/capacity/check', { service: 'dtfm', meter: 2, print_m: 2.1 });
    check('cek kapasitas memakai area print aktual', r.data.film === 2.1 && r.data.filmAuto === 2.04, r.data);
    r = await call(C.CS, 'POST', '/api/orders', order({ customer_code: 'TK-0001', meter: 2, print_m: 2.1 }));
    const F = r.data.id, noF = r.data.order_no;
    check('order dengan area desain 2 m dan area print 2,1 m', r.status === 201 && r.data.film === 2.1 && r.data.total === 46000, r.data);
    await pay(C.FAT, F, r.data.total);
    r = await film(C.SPV, 'activity', { request_key: key(), kind: 'testprint', cm: 10, result: 'yield' });
    check('test print yield wajib memilih order', r.status === 400, r);
    r = await film(C.SPV, 'activity', { request_key: key(), kind: 'testprint', cm: 10, result: 'yield', order_no: noF });
    check('test print cetak menjadi yield order', r.status === 201 && r.data.type === 'Produksi' && r.data.left === 98.86, r);
    const busyDtf = (await state(master)).orders.filter((o) => o.stage === 'dtf' && ['produksi', 'curing'].includes(o.status));
    for (const o of busyDtf) await post(C.SPV, o.dbId, 'finish', { materials: [{ lot: 'FLM001-01', produksi: o.reworkM ?? o.meter }] });
    const lastQc = (await state(C.SPV)).qcReports.filter((x) => x.machine === 'dtf').at(-1);
    if (lastQc.status !== 'siap') await call(C.SPV, 'POST', `/api/qc/morning/${lastQc.id}/decide`, { decision: 'siap' });
    r = await post(C.SPV, F, 'start');
    check('order dimulai', r.status === 200, [r, busyDtf.map((o) => o.id + ' ' + o.status), (await get(F)).status]);
    r = await post(C.SPV, F, 'finish', {});
    const left1 = (await state(C.SPV)).film.loaded.left;
    check('selesai cetak memotong otomatis: yield 1,9 m (2 m - test print) + margin cetak 0,1 m', r.status === 200 && r.data.film?.lot === 'PET1-01' && r.data.film.parts.map((p) => p.label + ' ' + p.qty).join() === 'Produksi 1.9,Margin cetak 0.1', r.data);
    check('QC reject 0,5 m', (await post(C.QC1, F, 'qc', { pass: false, reject_m: 0.5 })).status === 200);
    await post(C.SPV, F, 'start');
    r = await post(C.SPV, F, 'finish', {});
    check('cetak ulang: yield 0,5 m + margin satu file 0,04 m', r.status === 200 && r.data.film.parts.map((p) => p.label + ' ' + p.qty).join() === 'Produksi 0.5,Margin cetak 0.04', r.data);
    check('sisa roll terpasang berkurang 0,54 m', round((await state(C.SPV)).film.loaded.left) === round(left1 - 0.54));
    check('bin wajib saat roll dikembalikan', (await film(C.SPV, 'unload', {})).status === 400);
    check('roll dikembalikan ke rak', (await film(C.SPV, 'unload', { bin: 'A1.2' })).status === 200 && (await state(C.SPV)).film.loaded === null);
    check('roll dipasang lagi tanpa test film baru', (await film(C.SPV, 'load', { lot: 'PET1-01' })).data.left === round(left1 - 0.54));
    r = await film(C.SPV, 'unload', { finish: true });
    check('roll habis: margin akhir 45 cm, sisa masuk selisih', r.status === 200 && r.data.left === 0 && (await state(C.SPV)).film.loaded === null, r);
    check('FAT (accounting) membuka laporan PET film', (await film(C.FAT, 'report', {})).status === 200);
    check('Store Head tidak membuka laporan PET film', (await film(C.STH, 'report', {})).status === 403);
    r = await film(C.SPV, 'report', {});
    const b = r.data.batches.find((x) => x.batch === 'PET1'), roll = r.data.rolls.find((x) => x.lot === 'PET1-01');
    check('laporan per batch: yield = area desain (2 m, reject QC sudah dicetak ulang)', b && b.yield === 2 && b.rolls === 1 && b.initial === 100 && b.left === 0, b);
    check('laporan: internal usage = film baru + nozzle + QC + margin cetak + margin akhir', b.internal === round(0.45 + 0.4 + 0.12 + 0.1 + 0.04 + 0.45) && b.types['Margin akhir roll'] === 0.45 && b.types['Margin cetak'] === 0.14, b);
    check('laporan: reject = reject harian + reject QC', b.reject === round(0.01 + 0.06 + 0.5) && roll.place === 'Habis', b);
    check('laporan seimbang: GR = terpakai + sisa', round(b.yield + b.internal + b.reject + b.selisih + b.left) === 100 && b.used === 100, b);
    check('potongan harian bisa diubah di Pengaturan', (await call(master, 'PUT', '/api/admin/settings', { filmNozzleCm: 25 })).status === 200 && (await state(C.SPV)).film.defaults.nozzle === 25);
    check('potongan negatif ditolak', (await call(master, 'PUT', '/api/admin/settings', { filmEndCm: -1 })).status === 400);
    await call(master, 'PUT', '/api/admin/settings', { filmNozzleCm: null });
  }

  console.log('# Selesai cetak DTF: hasil aman (curing), reject sebagian, reject total; cetak ulang order yang sama tanpa tagihan baru');
  {
    const round = (x) => Math.round(x * 1000) / 1000;
    const film = async (cl, path, b) => call(cl, 'POST', '/api/film/' + path, b);
    await call(C.GDG, 'POST', '/api/stock/gr', { request_key: key(), sku: 'SDP-DTF-FLM-60', batch: 'PET2', rolls: 1, qty: 100, supplier: 'PT Film' });
    await call(C.GDG, 'POST', '/api/stock/putaway', { lot: 'PET2-01', bin: 'A1.2' });
    check('roll PET2 dipasang', (await film(C.SPV, 'load', { lot: 'PET2-01' })).status === 201);
    const lastQc = (await state(C.SPV)).qcReports.filter((x) => x.machine === 'dtf').at(-1);
    if (lastQc.status !== 'siap') await call(C.SPV, 'POST', `/api/qc/morning/${lastQc.id}/decide`, { decision: 'siap' });
    let r = await call(C.CS, 'POST', '/api/orders', order({ customer_code: 'TK-0001', meter: 1 }));
    const G = r.data.id, noG = r.data.order_no, totalG = r.data.total;
    await pay(C.FAT, G, totalG);
    const ledger = async () => (await state(master)).ledger.filter((e) => e.ref === noG);
    const sum = (rows, type) => round(rows.filter((e) => e.type === type).reduce((a, e) => a - e.qty, 0));
    check('order G mulai cetak', (await postRaw(C.SPV, G, 'start')).status === 200);
    check('reject sebagian wajib penyebab', (await postRaw(C.SPV, G, 'finish', { result: 'partial', reject_cm: 30 })).status === 400);
    check('reject sebagian wajib cm', (await postRaw(C.SPV, G, 'finish', { result: 'partial', reason: 'Tinta meleleh' })).status === 400);
    check('reject sebagian tidak boleh seluruh area', (await postRaw(C.SPV, G, 'finish', { result: 'partial', reject_cm: 100, reason: 'Tinta meleleh' })).status === 400);
    check('hasil tidak dikenal ditolak', (await postRaw(C.SPV, G, 'finish', { result: 'x' })).status === 400);
    check('order masih dicetak setelah isian ditolak (film belum dipotong)', (await get(G)).status === 'produksi' && (await ledger()).length === 0);
    r = await postRaw(C.SPV, G, 'finish', { result: 'partial', reject_cm: 30, reason: 'Tinta meleleh' });
    let o = await get(G);
    check('reject sebagian 30 cm: order yang sama kembali ke antrian cetak ulang 0,3 m', r.status === 200 && r.data.next === 'cetak_ulang' && r.data.reject_m === 0.3 && o.status === 'antrian' && o.reworkM === 0.3 && o.id === noG, [r.data, o]);
    let L = await ledger();
    check('area reject masuk Reject, sisanya yield', sum(L, 'Produksi') === 0.7 && sum(L, 'Reject') === 0.3, L);
    check('Reject tercatat dengan penyebab dan customer', L.some((e) => e.type === 'Reject' && /Reject sebagian.*Tinta meleleh.*Customer:/.test(e.note)), L);
    check('Log reject dengan cm dan penyebab', (await state(master)).loss.some((x) => x.id === noG && x.type === 'Reject' && /30 cm dari 100 cm.*Tinta meleleh/.test(x.reason)));
    check('tidak ada tagihan baru: total sama, tetap lunas', o.total === totalG && o.pay.reduce((a, p) => a + p.amount, 0) === totalG && (await state(master)).orders.filter((x) => x.id === noG).length === 1, o);
    check('cetak ulang bisa langsung dimulai (sudah lunas)', (await postRaw(C.SPV, G, 'start')).status === 200);
    r = await postRaw(C.SPV, G, 'finish', {});
    o = await get(G);
    check('cetak ulang aman: yield 0,3 m + margin satu file, lalu curing', r.status === 200 && r.data.next === 'curing' && r.data.film.parts.map((p) => p.label + ' ' + p.qty).join() === 'Produksi 0.3,Margin cetak 0.04' && o.status === 'curing' && o.finished > 0, [r.data, o]);
    L = await ledger();
    check('order curing tidak memakai slot mesin di jadwal kapasitas', !((await state(master)).capacity?.slots || []).some((x) => x.id === G));
    check('total yield = area desain 1 m, reject 0,3 m', sum(L, 'Produksi') === 1 && sum(L, 'Reject') === 0.3, L);
    check('order berikutnya dibuat', (await call(C.CS, 'POST', '/api/orders', order({ customer_code: 'TK-0001', meter: 1 }))).status === 201);
    const H = (await state(master)).orders.filter((x) => x.status === 'bayar').at(-1);
    await pay(C.FAT, H.dbId, H.total);
    r = await postRaw(C.SPV, H.dbId, 'start');
    check('mesin bebas saat curing: order berikutnya langsung mulai cetak', r.status === 200, [r, H.status]);
    check('order curing tidak booking roll lagi', !(await state(master)).materials.needs.some((n) => n.id === G));
    check('selesai cetak lagi saat curing ditolak', (await postRaw(C.SPV, G, 'finish', {})).status === 409);
    check('CS tidak menekan Selesai curing', (await postRaw(C.CS, G, 'cure')).status === 403);
    r = await postRaw(C.SPV, G, 'cure');
    check('selesai curing: order menunggu QC', r.status === 200 && (await get(G)).status === 'qc', r);
    check('selesai curing dua kali ditolak', (await postRaw(C.SPV, G, 'cure')).status === 409);
    r = await postRaw(C.SPV, H.dbId, 'finish', { result: 'total', reason: 'Garis / banding nozzle' });
    const Lh = (await state(master)).ledger.filter((e) => e.ref === H.id);
    o = await get(H.dbId);
    check('reject total: seluruh area desain masuk Reject dan dicetak ulang', r.status === 200 && r.data.reject_m === 1 && o.status === 'antrian' && o.reworkM === 1 && sum(Lh, 'Produksi') === 0 && sum(Lh, 'Reject') === 1, [r.data, Lh]);
    await postRaw(C.SPV, H.dbId, 'start');
    await post(C.SPV, H.dbId, 'finish', {});
    check('cetak ulang reject total selesai dan masuk QC', (await get(H.dbId)).status === 'qc');
    check('lama curing bisa diatur', (await call(master, 'PUT', '/api/admin/settings', { cureDtf: 15 })).status === 200 && (await state(C.SPV)).settings.cureDtf === 15);
    await call(master, 'PUT', '/api/admin/settings', { cureDtf: null });
    await film(C.SPV, 'unload', { finish: true });
  }

  console.log('# Maintenance mesin: mesin berhenti, jadwal bergeser, PET film test dan reject, masuk Report');
  {
    const mt = (cl, path, b) => call(cl, 'POST', '/api/maintenance/' + path, b);
    await call(C.GDG, 'POST', '/api/stock/gr', { request_key: key(), sku: 'SDP-DTF-FLM-60', batch: 'PETMT', rolls: 1, qty: 100, supplier: 'PT Film' });
    await call(C.GDG, 'POST', '/api/stock/putaway', { lot: 'PETMT-01', bin: 'A1.2' });
    check('roll PETMT dipasang', (await call(C.SPV, 'POST', '/api/film/load', { lot: 'PETMT-01' })).status === 201);
    const lastQc = (await state(C.SPV)).qcReports.filter((x) => x.machine === 'dtf').at(-1);
    if (lastQc.status !== 'siap') await call(C.SPV, 'POST', `/api/qc/morning/${lastQc.id}/decide`, { decision: 'siap' });
    let r = await call(C.CS, 'POST', '/api/orders', order({ customer_code: 'TK-0001', meter: 1 }));
    const M = r.data.id, noM = r.data.order_no;
    await pay(C.FAT, M, r.data.total);
    let st = await state(master);
    const before = st.capacity.slots.find((x) => x.id === M);
    check('CS tidak memulai maintenance', (await mt(C.CS, 'start', { machine: 'dtf', cause: 'Hasil print bergaris', est_min: 60 })).status === 403);
    check('penyebab tidak dikenal ditolak', (await mt(C.SPV, 'start', { machine: 'dtf', cause: 'rusak', est_min: 60 })).status === 400);
    check('perkiraan menit tidak valid ditolak', (await mt(C.SPV, 'start', { machine: 'dtf', cause: 'Head cleaning', est_min: 2 })).status === 400);
    check('penyebab Lainnya wajib keterangan', (await mt(C.SPV, 'start', { machine: 'dtf', cause: 'Lainnya', est_min: 30 })).status === 400);
    r = await mt(C.SPV, 'start', { machine: 'dtf', cause: 'Hasil print bergaris', est_min: 120, note: 'garis di tengah desain' });
    const mtId = (await state(master)).maintenance.at(-1).id, mtNo = r.data.no;
    check('operator memulai maintenance bernomor MT', r.status === 201 && /^MT-\d{6}-01$/.test(mtNo) && r.data.expect > Date.now(), r);
    check('maintenance kedua di mesin yang sama ditolak', (await mt(C.SPV, 'start', { machine: 'dtf', cause: 'Head cleaning', est_min: 30 })).status === 409);
    st = await state(master);
    const after = st.capacity.slots.find((x) => x.id === M);
    check('jadwal order bergeser sampai perkiraan maintenance selesai', before && after && after.start >= r.data.expect && after.start > before.start, [before, after, r.data.expect]);
    check('state memuat maintenance yang berjalan', st.maintenance.some((x) => x.no === mtNo && x.end === null && x.expect === r.data.expect && x.cause === 'Hasil print bergaris'));
    check('Capacity Board menampilkan segmen maintenance', st.capacity.board.some((d) => d.machine === 'dtf' && d.segs.some((s) => s.kind === 'down')));
    check('mulai cetak saat maintenance ditolak', (await postRaw(C.SPV, M, 'start')).status === 409);
    r = await mt(C.SPV, 'extend', { id: mtId, est_min: 180 });
    check('perkiraan maintenance diperpanjang', r.status === 200 && r.data.expect > (await state(master)).maintenance.find((x) => x.no === mtNo).start, r);
    check('selesai tanpa tindakan ditolak', (await mt(C.SPV, 'end', { id: mtId })).status === 400);
    check('order reject yang bukan DTF ditolak', (await mt(C.SPV, 'end', { id: mtId, action: 'x', reject_cm: 10, order_no: 'TIDAK-ADA' })).status === 400);
    const left0 = (await state(C.SPV)).film.loaded.left;
    r = await mt(C.SPV, 'end', { id: mtId, action: 'Head cleaning 2x, nozzle lengkap', film_cm: 20, reject_cm: 30, order_no: noM });
    check('maintenance selesai: film test dan reject dipotong dari roll terpasang', r.status === 200 && r.data.lot === 'PETMT-01' && r.data.left === Math.round((left0 - 0.5) * 1000) / 1000, r);
    st = await state(master);
    check('PET film test masuk Test maintenance (internal usage)', st.ledger.some((l) => l.lot === 'PETMT-01' && l.type === 'Test maintenance' && l.qty === -0.2 && l.ref === mtNo));
    check('cetakan gagal masuk Reject untuk order yang terkena', st.ledger.some((l) => l.lot === 'PETMT-01' && l.type === 'Reject' && l.qty === -0.3 && l.ref === noM));
    check('log reject menyebut maintenance dan penyebab', st.loss.some((x) => x.id === noM && x.type === 'Reject' && /0\.3 m .*maintenance MT-.*Hasil print bergaris/.test(x.reason)));
    check('maintenance selesai dua kali ditolak', (await mt(C.SPV, 'end', { id: mtId, action: 'x' })).status === 409);
    check('mesin tidak lagi maintenance', !st.maintenance.some((x) => x.machine === 'dtf' && x.end === null));
    check('mulai cetak setelah maintenance selesai', (await postRaw(C.SPV, M, 'start')).status === 200);
    await postRaw(C.SPV, M, 'finish', {});
    await postRaw(C.SPV, M, 'cure');
    r = await mt(C.SPV, 'start', { machine: 'subp', cause: 'Film / kertas macet', est_min: 15 });
    const subId = (await state(master)).maintenance.at(-1).id;
    check('maintenance kedua hari ini bernomor 02', r.status === 201 && r.data.no.endsWith('-02'), r);
    check('potongan PET film untuk mesin sublim ditolak', (await mt(C.SPV, 'end', { id: subId, action: 'kertas dirapikan', film_cm: 10 })).status === 400);
    check('maintenance sublim selesai tanpa potongan film', (await mt(C.SPV, 'end', { id: subId, action: 'kertas dirapikan' })).status === 200);
    const today = (await state(master)).today;
    r = await call(master, 'POST', '/api/report', { from: today, to: today });
    const row = r.data.maintenance?.find((x) => x.no === mtNo);
    check('Report memuat maintenance: mesin, penyebab, tindakan, film, lama', row && row.machine === 'dtf' && row.cause === 'Hasil print bergaris' && row.action.startsWith('Head cleaning') && row.filmCm === 20 && row.rejectCm === 30 && row.minutes >= 0 && row.lost >= 0 && r.data.maintenance.length === 2, r.data.maintenance);
    r = await call(C.SPV, 'POST', '/api/film/report', {});
    const bt = r.data.batches.find((x) => x.batch === 'PETMT');
    check('laporan PET film: Test maintenance masuk internal usage', bt && bt.types['Test maintenance'] === 0.2 && bt.internal >= 0.2 && bt.reject >= 0.3, bt);
    await call(C.SPV, 'POST', '/api/film/unload', { finish: true });
  }

  console.log('# Tinta dan powder DTF: nomor botol, pasang di mesin, titik pengajuan');
  {
    const sup = async (cl, path, b) => call(cl, 'POST', '/api/supply/' + path, b);
    const WH = 'SDP-DTF-INK-WH', CY = 'SDP-DTF-INK-CY', PW = 'SDP-DTF-PWD-01';
    const skuOf = (st, c) => st.skus.find((k) => k.code === c), slotOf = (st, c) => st.supply.slots.find((x) => x.sku === c);
    let st = await state(master);
    const base = skuOf(st, WH).packs; // GR tinta putih dari uji sebelumnya
    check('safety stock: tinta putih 5 botol, tinta lain 2, powder 1, PET film 500 m', skuOf(st, WH).reorder === 5 && skuOf(st, CY).reorder === 2 && skuOf(st, PW).reorder === 1 && skuOf(st, 'SDP-DTF-FLM-60').reorder === 500, st.skus);
    check('slot per mesin: DTF (C, M, Y, K, W, cleaning, powder), printer sublim (tinta, kertas), press (kertas pelindung); PET film dan kain tidak', st.supply.slots.filter((x) => x.sku.startsWith('SDP-')).map((x) => x.sku.slice(4)).join() === 'DTF-INK-CY,DTF-INK-MG,DTF-INK-YL,DTF-INK-BK,DTF-INK-WH,DTF-CLN-01,DTF-CLN-02,DTF-PWD-01,SUB-INK-CY,SUB-INK-MG,SUB-INK-YL,SUB-INK-BK,SUB-PPR-01,SUB-TSU-01' && !st.supply.slots.some((x) => x.sku === 'SDP-DTF-FLM-60' || x.sku === 'KIM001'), st.supply.slots.map((x) => x.sku));
    check('GR 4 botol tinta putih bernomor', (await call(C.GDG, 'POST', '/api/stock/gr', { request_key: key(), sku: WH, batch: 'INKW1', rolls: 4, qty: 1000, supplier: 'PT Tinta' })).data.lots?.join() === 'INKW1-01,INKW1-02,INKW1-03,INKW1-04');
    check('botol belum put away tidak bisa dipasang', (await sup(C.SPV, 'load', { lot: 'INKW1-01' })).status === 409);
    for (const l of ['INKW1-01', 'INKW1-02']) await call(C.GDG, 'POST', '/api/stock/putaway', { lot: l, bin: 'A1.2' });
    st = await state(master);
    check('4 botol putih bertambah, 2 menunggu put away, 2 di rak', skuOf(st, WH).packs === base + 4 && slotOf(st, WH).rack.filter((l) => l.lot.startsWith('INKW1')).length === 2 && slotOf(st, WH).loaded === null, slotOf(st, WH));
    check('CMYK tanpa stok: 0 botol', skuOf(st, CY).packs === 0 && slotOf(st, CY).packs === 0);
    check('CS tidak memasang tinta', (await sup(C.CS, 'load', { lot: 'INKW1-01' })).status === 403);
    check('roll kain bukan tinta / powder', (await sup(C.SPV, 'load', { lot: 'RCVKN001-01' })).status === 400);
    r = await sup(C.SPV, 'load', { lot: 'INKW1-01' });
    check('Operator / SPV memasang botol putih 01', r.status === 201 && r.data.sku === WH && r.data.replaced === null, r);
    check('botol kedua ditolak tanpa keterangan botol lama', (await sup(C.SPV, 'load', { lot: 'INKW1-02' })).status === 409);
    check('botol yang sama tidak dipasang dua kali', (await sup(C.SPV, 'load', { lot: 'INKW1-01', prev: 'habis' })).status === 409);
    st = await state(C.SPV);
    check('state: botol terpasang terlihat di Production Board', slotOf(st, WH).loaded?.lot === 'INKW1-01' && slotOf(st, WH).loaded.batch === 'INKW1' && slotOf(st, WH).rack.filter((l) => l.lot.startsWith('INKW1')).map((l) => l.lot).join() === 'INKW1-02', slotOf(st, WH));
    r = await sup(C.SPV, 'load', { lot: 'INKW1-02', prev: 'habis' });
    st = await state(master);
    check('ganti botol: 01 habis, 02 terpasang, botol berkurang satu', r.status === 201 && r.data.replaced === 'INKW1-01' && st.lots.find((l) => l.lot === 'INKW1-01').status === 'habis' && skuOf(st, WH).packs === base + 3 && slotOf(st, WH).loaded.lot === 'INKW1-02', [r, skuOf(st, WH)]);
    check('baseline otomatis: botol 01 untuk hasil cetak sampai botol 02 dipasang', slotOf(st, WH).base?.list?.[0]?.lot === 'INKW1-01' && slotOf(st, WH).base.list[0].qty > 0, slotOf(st, WH).base);
    check('kartu stok: loading dan habis tercatat', st.ledger.some((l) => l.lot === 'INKW1-01' && l.type === 'Habis' && l.qty === -1000) && st.ledger.some((l) => l.lot === 'INKW1-02' && l.type === 'Loading'));
    check('kembali ke rak butuh bin', (await sup(C.SPV, 'unload', { sku: WH })).status === 400);
    check('botol dikembalikan ke rak', (await sup(C.SPV, 'unload', { sku: WH, bin: 'A1.2' })).status === 200 && slotOf(await state(C.SPV), WH).loaded === null);
    check('lepas tanpa botol terpasang ditolak', (await sup(C.SPV, 'unload', { sku: WH, finish: true })).status === 409);
    await sup(C.SPV, 'load', { lot: 'INKW1-02' });
    check('botol habis langsung dari mesin', (await sup(C.SPV, 'unload', { sku: WH, finish: true })).status === 200 && skuOf(await state(master), WH).packs === base + 2);
    check('titik pengajuan bukan bilangan bulat ditolak', (await call(C.GDG, 'PUT', '/api/stock/sku/' + WH, { min: 0, reorder: 1.5 })).status === 400);
    check('titik pengajuan negatif ditolak', (await call(C.GDG, 'PUT', '/api/stock/sku/' + WH, { min: 0, reorder: -1 })).status === 400);
    check('Gudang mengubah titik pengajuan', (await call(C.GDG, 'PUT', '/api/stock/sku/' + WH, { min: 0, reorder: 1 })).status === 200 && skuOf(await state(master), WH).reorder === 1);
    check('tanpa reorder, titik pengajuan tidak berubah', (await call(C.GDG, 'PUT', '/api/stock/sku/' + WH, { min: 0 })).status === 200 && skuOf(await state(master), WH).reorder === 1);
    await call(C.GDG, 'PUT', '/api/stock/sku/' + WH, { min: 0, reorder: 3 });
    await call(C.GDG, 'POST', '/api/stock/putaway', { lot: 'INKW1-03', bin: 'A1.2' });
    await sup(C.SPV, 'load', { lot: 'INKW1-03' });
    check('master menghapus botol terpasang beserta riwayat pasang', (await call(master, 'DELETE', '/api/manage/lots/INKW1-03')).status === 200 && slotOf(await state(C.SPV), WH).loaded === null);
    // Sublim: perlakuan sama untuk tinta sublim, kertas sublim roll, dan kertas pelindung press.
    const PPR = 'SDP-SUB-PPR-01', SCY = 'SDP-SUB-INK-CY';
    st = await state(master);
    check('safety stock sublim: tinta 2 botol, kertas 200 m, kertas pelindung 100 m', skuOf(st, SCY).reorder === 2 && skuOf(st, PPR).reorder === 200 && skuOf(st, 'SDP-SUB-TSU-01').reorder === 100 && slotOf(st, PPR).machine === 'subp' && slotOf(st, 'SDP-SUB-TSU-01').machine === 'cal');
    const pp = (await call(C.GDG, 'POST', '/api/stock/gr', { request_key: key(), sku: PPR, batch: 'PPRS1', rolls: 2, qty: 100, supplier: 'PT Kertas' })).data.lots;
    for (const l of pp) await call(C.GDG, 'POST', '/api/stock/putaway', { lot: l, bin: 'A1.2' });
    check('roll kertas sublim dipasang di printer sublim', (await sup(C.SPV, 'load', { lot: 'PPRS1-01' })).status === 201);
    r = await sup(C.SPV, 'load', { lot: 'PPRS1-02', prev: 'habis' });
    st = await state(master);
    check('ganti roll kertas sublim: roll lama habis di Printer Sublim, sisa 1 roll = perlu pengajuan', r.data.replaced === 'PPRS1-01' && skuOf(st, PPR).packs === 1 && st.ledger.some((l) => l.lot === 'PPRS1-01' && l.type === 'Habis' && l.ref === 'Printer Sublim'), r);
    // Tinta terpasang berkurang otomatis mengikuti PET film yang terpotong.
    await call(C.GDG, 'POST', '/api/stock/gr', { request_key: key(), sku: 'SDP-DTF-FLM-60', batch: 'PETINK', rolls: 1, qty: 100, supplier: 'PT Film' });
    await call(C.GDG, 'POST', '/api/stock/putaway', { lot: 'PETINK-01', bin: 'A1.2' });
    await call(C.GDG, 'POST', '/api/stock/gr', { request_key: key(), sku: WH, batch: 'INKW2', rolls: 1, qty: 1000, supplier: 'PT Tinta' });
    await call(C.GDG, 'POST', '/api/stock/putaway', { lot: 'INKW2-01', bin: 'A1.2' });
    check('pakai per m negatif ditolak', (await call(C.GDG, 'PUT', '/api/stock/sku/' + WH, { min: 0, per_m: -1 })).status === 400);
    check('atur pakai per m tinta putih 11 ml', (await call(C.GDG, 'PUT', '/api/stock/sku/' + WH, { min: 0, per_m: 11 })).status === 200 && skuOf(await state(master), WH).perM === 11);
    await sup(C.SPV, 'load', { lot: 'INKW2-01' });
    r = await call(C.SPV, 'POST', '/api/film/load', { lot: 'PETINK-01', new_test: true });
    st = await state(master);
    check('loading film + test film baru 45 cm memotong tinta putih 4,95 ml', r.status === 201 && slotOf(st, WH).loaded.left === 995.05 && st.ledger.some((l) => l.lot === 'INKW2-01' && l.type === 'Pakai per m film' && l.qty === -4.95), slotOf(st, WH));
    check('tinta tanpa baseline tidak dipotong', st.ledger.every((l) => l.code !== CY || l.type !== 'Pakai per m film'));
    await call(C.SPV, 'POST', '/api/film/activity', { request_key: key(), kind: 'reject', cm: 1000, note: 'uji tinta', customer: 'Internal' });
    check('reject 10 m memotong 110 ml', slotOf(await state(master), WH).loaded.left === 885.05);
    await call(C.SPV, 'POST', '/api/film/activity', { request_key: key(), kind: 'reject', cm: 8900, note: 'uji tinta habis', customer: 'Internal' });
    st = await state(master);
    check('pemakaian melebihi sisa: botol estimasi habis (0) tapi tetap terpasang', slotOf(st, WH).loaded?.left === 0 && slotOf(st, WH).loaded.lot === 'INKW2-01', slotOf(st, WH));
    await call(C.SPV, 'POST', '/api/film/unload', { finish: true });
    check('margin akhir roll tidak memotong tinta', slotOf(await state(master), WH).loaded.left === 0);
    check('botol ditandai habis', (await sup(C.SPV, 'unload', { sku: WH, finish: true })).status === 200);
    st = await state(master);
    check('kalibrasi: 1000 ml untuk 99,45 m PET film = 10,06 ml/m', slotOf(st, WH).last?.lot === 'INKW2-01' && slotOf(st, WH).last.meters === 99.45 && slotOf(st, WH).last.perM === 10.06, slotOf(st, WH).last);
    await call(C.GDG, 'PUT', '/api/stock/sku/' + WH, { min: 0, per_m: null });
    r = await call(C.SPV, 'POST', '/api/film/day', {});
    check('rincian PET film hari ini: per potongan dengan jenis dan keterangan', r.status === 200 && r.data.entries.some((e) => e.lot === 'PETINK-01' && e.type === 'Test PET film baru' && e.m === 0.45) && r.data.entries.some((e) => e.type === 'Reject' && e.m === 10) && r.data.groups.internal.includes('Cek nozzle'), r.data.entries?.slice(-3));
    check('rincian harian: tanggal salah ditolak', (await call(C.SPV, 'POST', '/api/film/day', { day: '2026-13-40' })).status === 400);
    check('Store Head tidak membuka rincian PET film', (await call(C.STH, 'POST', '/api/film/day', {})).status === 403);
    check('slot tinta: terpakai hari ini tercatat', slotOf(await state(master), WH).today >= 1000);
    r = await call(C.CS, 'POST', '/api/orders', order({ customer_code: 'TK-0001', meter: 1, file_ref: undefined }));
    check('input order tanpa berkas diterima', r.status === 201, r);
    await pay(C.FAT, r.data.id, r.data.total);
    check('order tanpa berkas langsung antrian setelah lunas', (await get(r.data.id)).status === 'antrian', await get(r.data.id));
    // Sublim: kertas terpotong otomatis dari roll terpasang, tinta sublim per m kertas, kertas pelindung per m press.
    const TSU = 'SDP-SUB-TSU-01';
    await call(C.GDG, 'POST', '/api/stock/gr', { request_key: key(), sku: SCY, batch: 'SINK1', rolls: 1, qty: 1000, supplier: 'PT Tinta' });
    await call(C.GDG, 'POST', '/api/stock/putaway', { lot: 'SINK1-01', bin: 'A1.2' });
    await call(C.GDG, 'POST', '/api/stock/gr', { request_key: key(), sku: TSU, batch: 'TSU1', rolls: 1, qty: 100, supplier: 'PT Kertas' });
    await call(C.GDG, 'POST', '/api/stock/putaway', { lot: 'TSU1-01', bin: 'A1.2' });
    check('atur tinta sublim 4 ml per m kertas dan kertas pelindung 1 m per m press', (await call(C.GDG, 'PUT', '/api/stock/sku/' + SCY, { min: 0, per_m: 4 })).status === 200 && (await call(C.GDG, 'PUT', '/api/stock/sku/' + TSU, { min: 0, per_m: 1 })).status === 200);
    await sup(C.SPV, 'load', { lot: 'SINK1-01' });
    await sup(C.SPV, 'load', { lot: 'TSU1-01' });
    st = await state(master);
    check('state: kertas sublim ditandai bahan utama, media per mesin', slotOf(st, PPR).main === true && slotOf(st, SCY).main === false && slotOf(st, SCY).media === 'kertas sublim' && slotOf(st, TSU).media === 'press', [slotOf(st, PPR), slotOf(st, SCY)]);
    const paperBefore = slotOf(st, PPR).loaded.left;
    r = await call(C.CS, 'POST', '/api/orders', order({ service: 'sub', width: 'priceSub160', meter: 5, customer_code: 'TK-0002', fabric_sku: 'KIM001' }));
    const S2 = r.data.id;
    await pay(C.FAT, S2, r.data.total);
    check('order sublim mulai print', (await post(C.SPV, S2, 'start')).status === 200);
    r = await post(C.SPV, S2, 'finish', {});
    st = await state(master);
    check('selesai print tanpa isian roll: kertas sublim terpotong 5 m dari roll terpasang', r.status === 200 && r.data.next === 'press' && r.data.film?.lot === 'PPRS1-02' && slotOf(st, PPR).loaded.left === Math.round((paperBefore - 5) * 1000) / 1000, [r.data, slotOf(st, PPR).loaded]);
    check('tinta sublim cyan berkurang 20 ml (5 m kertas x 4 ml)', slotOf(st, SCY).loaded.left === 980 && st.ledger.some((l) => l.lot === 'SINK1-01' && l.type === 'Pakai per m kertas' && l.qty === -20), slotOf(st, SCY).loaded);
    check('tinta sublim tanpa baseline tidak dipotong', st.ledger.every((l) => l.code !== 'SDP-SUB-INK-MG' || l.type !== 'Pakai per m kertas'));
    await post(C.SPV, S2, 'start');
    r = await post(C.SPV, S2, 'finish', { temp: 200, seconds: 40, materials: [{ lot: 'RCVKN001-01', produksi: 5 }] });
    st = await state(master);
    check('press selesai: kertas pelindung berkurang 5 m', r.status === 200 && slotOf(st, TSU).loaded.left === 95 && st.ledger.some((l) => l.lot === 'TSU1-01' && l.type === 'Pakai per m press' && l.qty === -5), slotOf(st, TSU).loaded);
    check('tinta sublim tidak ikut berkurang saat press', slotOf(st, SCY).loaded.left === 980);
    check('tinta sublim ditandai habis', (await sup(C.SPV, 'unload', { sku: SCY, finish: true })).status === 200);
    st = await state(master);
    check('kalibrasi tinta sublim: 1000 ml untuk 5 m kertas = 200 ml/m', slotOf(st, SCY).last?.meters === 5 && slotOf(st, SCY).last.perM === 200, slotOf(st, SCY).last);
    await call(C.GDG, 'PUT', '/api/stock/sku/' + SCY, { min: 0, per_m: null });
    await call(C.GDG, 'PUT', '/api/stock/sku/' + TSU, { min: 0, per_m: null });
  }

  console.log('# Kelola Data (khusus master)');
  check('SPV tidak bisa mengelola data', (await call(C.SPV, 'DELETE', '/api/manage/orders/' + A)).status === 403);
  check('CS tidak bisa membersihkan data', (await call(C.CS, 'POST', '/api/manage/reset', { confirm: 'HAPUS SEMUA' })).status === 403);
  r = await call(C.CS, 'POST', '/api/orders', order({ customer_code: 'TK-0001' }));
  const E = r.data.id;
  await pay(C.FAT, E, r.data.total, { method: 'Tunai' });
  check('master mengubah order', (await call(master, 'PATCH', '/api/manage/orders/' + E, { customer_name: 'Nama Baru', status: 'antrian', note: 'diubah' })).status === 200);
  o = await get(E);
  check('perubahan tersimpan', o.customer === 'Nama Baru' && o.status === 'antrian' && o.note === 'diubah', o);
  check('status tidak sah ditolak', (await call(master, 'PATCH', '/api/manage/orders/' + E, { status: 'xxx' })).status === 400);
  check('master menghapus pembayaran', (await call(master, 'DELETE', '/api/manage/payments/' + o.pay[0].id)).status === 200 && (await get(E)).pay.length === 0);
  check('pelanggan yang punya order tidak bisa dihapus', (await call(master, 'DELETE', '/api/manage/customers/1')).status === 409);
  const stockOf = async () => (await state(master)).skus.find((s) => s.code === 'SDP-DTF-FLM-60').stock;
  const before = await stockOf();
  check('master menghapus order selesai', (await call(master, 'DELETE', '/api/manage/orders/' + A)).status === 200 && !(await get(A)));
  // 10,5 m pemakaian order + 0,01 m cetak ulang reject order A di roll PET1-01
  check('pemakaian bahan order terhapus dikembalikan ke stok', Math.abs((await stockOf()) - before - 10.51) < 1e-6, [before, await stockOf()]);
  check('master menghapus roll', (await call(master, 'DELETE', '/api/manage/lots/FLM001-01')).status === 200 && (await call(master, 'DELETE', '/api/manage/lots/PET1-01')).status === 200 && (await stockOf()) === 0);
  let st2 = await state(master);
  check('master menghapus log', (await call(master, 'DELETE', '/api/manage/logs/' + st2.loss[0].logId)).status === 200);
  check('master menghapus laporan QC', (await call(master, 'DELETE', '/api/manage/qc/' + st2.qcReports[0].id)).status === 200);
  const spare = st2.users.find((u) => u.code === 'STH2');
  check('master mengubah nama akun', (await call(master, 'PATCH', '/api/admin/users/' + spare.id, { name: 'Toko Dua' })).status === 200);
  check('master menghapus akun tanpa berkas', (await call(master, 'DELETE', '/api/manage/users/' + spare.id)).status === 200);
  check('master tidak bisa menghapus dirinya', (await call(master, 'DELETE', '/api/manage/users/' + st2.users.find((u) => u.code === 'MASTER1').id)).status === 403);

  check('reset butuh kata konfirmasi', (await call(master, 'POST', '/api/manage/reset', { confirm: 'ya' })).status === 400);
  check('master membersihkan data simulasi', (await call(master, 'POST', '/api/manage/reset', { confirm: 'HAPUS SEMUA', customers: true })).status === 200);
  st2 = await state(master);
  check('data kosong, akun dan harga tetap', st2.orders.length === 0 && (await call(master, 'POST', '/api/customers/search', {})).data.total === 0 && st2.qcReports.length === 0 && st2.skus.length === 28 && st2.lots.length === 0 && st2.bins.length === 11 && st2.skus.every((s) => s.stock === 0) && st2.users.length > 5 && st2.settings.priceDtf === 23000, st2);
  r = await call(C.CS, 'POST', '/api/orders', order({ name: 'Setelah Reset', wa: '0800' }));
  check('input order setelah reset berjalan', r.status === 201, r);

  console.log('# Cycle Count bahan baku');
  const FLM = 'SDP-DTF-FLM-60', PWD = 'SDP-DTF-PWD-01';
  let cc = (await state(C.FAT)).cycle;
  check('FAT membuka Cycle Count, baseline PET film awal ada', cc && cc.baselines.some((b) => b.sku === FLM && b.tare === 1000 && b.refQty === 10 && b.refG === 1000), cc);
  check('CS tidak punya Cycle Count', (await state(C.CS)).cycle === undefined && (await call(C.CS, 'POST', '/api/cycle/start', {})).status === 403);
  await call(C.GDG, 'POST', '/api/stock/gr', { request_key: key(), sku: FLM, batch: 'CCF001', rolls: 1, qty: 100, supplier: 'PT Film' });
  await call(C.GDG, 'POST', '/api/stock/gr', { request_key: key(), sku: PWD, batch: 'CCP001', rolls: 1, qty: 5000, supplier: 'PT Powder' });
  await call(C.GDG, 'POST', '/api/stock/putaway', { lot: 'CCF001-01', bin: 'A1-05' });
  await call(C.GDG, 'POST', '/api/stock/putaway', { lot: 'CCP001-01', bin: 'A1-05' });
  r = await call(C.GDG, 'POST', '/api/cycle/start', { bin: 'a1-05', note: 'uji' });
  const ccNo = r.data?.no;
  check('Gudang memulai sesi per bin', r.status === 201 && /^CC-\d{6}-01$/.test(ccNo) && r.data.lots === 2, r);
  check('roll yang sedang dihitung tidak masuk sesi lain', (await call(C.GDG, 'POST', '/api/cycle/start', { bin: 'A1-05' })).status === 409);
  let line = (await state(C.GDG)).cycle.counts.find((s) => s.no === ccNo).lines.find((l) => l.lot === 'CCF001-01');
  check('petugas tidak melihat stok sistem sebelum menghitung', line.system === null && line.variance === null, line);
  check('selisih besar tanpa keterangan ditolak', (await call(C.GDG, 'POST', '/api/cycle/count', { cc_no: ccNo, lot: 'CCF001-01', gross_g: 8000 })).status === 400);
  r = await call(C.GDG, 'POST', '/api/cycle/count', { cc_no: ccNo, lot: 'CCF001-01', gross_g: 8000, note: 'test print dan nozzle belum dicatat' });
  check('PET 8 kg = 70 m (selongsong 1 kg, 1 kg per 10 m)', r.status === 200 && r.data.counted === 70 && r.data.variance === undefined, r);
  check('powder tanpa baseline tidak bisa ditimbang', (await call(C.GDG, 'POST', '/api/cycle/count', { cc_no: ccNo, lot: 'CCP001-01', gross_g: 5150 })).status === 400);
  check('Gudang tidak mengubah baseline', (await call(C.GDG, 'POST', '/api/cycle/baseline', { sku: PWD, method: 'timbang', tare_g: 200, ref_qty: 1000, ref_g: 1000 })).status === 403);
  check('FAT mengatur baseline powder', (await call(C.FAT, 'POST', '/api/cycle/baseline', { sku: PWD, method: 'timbang', tare_g: 200, ref_qty: 1000, ref_g: 1000, note: 'kantong 200 g' })).status === 200);
  check('berat di bawah wadah ditolak', (await call(C.GDG, 'POST', '/api/cycle/count', { cc_no: ccNo, lot: 'CCP001-01', gross_g: 150 })).status === 400);
  r = await call(C.GDG, 'POST', '/api/cycle/count', { cc_no: ccNo, lot: 'CCP001-01', gross_g: 5150 });
  check('powder 5.150 g - kantong 200 g = 4.950 g, selisih 1% tanpa keterangan', r.status === 200 && r.data.counted === 4950, r);
  check('Gudang tidak memposting', (await call(C.GDG, 'POST', '/api/cycle/post', { cc_no: ccNo })).status === 403);
  check('pemakaian setelah roll dihitung', (await call(C.SPV, 'POST', '/api/stock/use', { request_key: key(), lot: 'CCF001-01', test: 0.45, note: 'test PET film baru' })).status === 201);
  r = await call(C.FAT, 'POST', '/api/cycle/post', { cc_no: ccNo });
  check('FAT memposting selisih', r.status === 200 && r.data.adjusted === 2, r);
  let st3 = await state(master);
  check('stok mengikuti hasil hitung, pemakaian setelah hitung tetap terpotong', st3.lots.find((l) => l.lot === 'CCF001-01').left === 69.55 && st3.skus.find((k) => k.code === FLM).stock === 69.55 && st3.skus.find((k) => k.code === PWD).stock === 4950, st3.lots);
  check('selisih tercatat di kartu stok', st3.ledger.some((l) => l.type === 'Cycle Count' && l.lot === 'CCF001-01' && l.qty === -30 && l.ref === ccNo), st3.ledger.slice(0, 4));
  check('laporan memuat batch, bin, dan tanggal datang', st3.cycle.counts[0].status === 'diposting' && (await state(C.FAT)).lots.some((l) => l.lot === 'CCP001-01' && l.batch === 'CCP001' && l.bin === 'A1-05' && l.at > 0));
  check('sesi yang sudah diposting tidak bisa diposting lagi', (await call(C.FAT, 'POST', '/api/cycle/post', { cc_no: ccNo })).status === 409);
  r = await call(C.GDG, 'POST', '/api/cycle/start', { skus: [FLM] });
  check('sesi kedua di hari yang sama bernomor 02', r.status === 201 && r.data.no.endsWith('-02'), r);
  check('posting sebelum semua dihitung ditolak', (await call(C.SPV, 'POST', '/api/cycle/post', { cc_no: r.data.no })).status === 409);
  check('QC tidak membatalkan', (await call(C.QC1, 'POST', '/api/cycle/cancel', { cc_no: r.data.no })).status === 403);
  check('pembuat membatalkan sesi', (await call(C.GDG, 'POST', '/api/cycle/cancel', { cc_no: r.data.no })).status === 200);
  const fresh = (await call(master, 'POST', '/api/daily', { date: (await state(master)).today })).data;
  check('riwayat order lama tidak menempel pada order baru', fresh.checks.length === 0 && (await call(master, 'POST', '/api/analytics', { period: 'day', date: fresh.date })).data.current.ready.count === 0, fresh.checks);
  for (let i = 0; i < 5; i++) await login(client(), 'MGR', 'salah-salah-1');
  check('login dibatasi setelah 5 gagal', (await login(client(), 'MGR', PW2)).status === 429);

  console.log(`\nHasil: ${pass} lolos, ${fail} gagal`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });
