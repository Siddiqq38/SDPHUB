import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { addWorkSeconds, effectiveSeconds, localDay } from '../src/lib/calendar.ts';
import { hashPassword, passwordProblem, verifyPassword } from '../src/lib/auth.ts';
import { MORNING, RETAIL, buildItems, filmCm, tier, totalOf, FILE_CHECKS, QC_CHECKS, GRANTABLE } from '../src/domain.ts';

const wita = (iso: string) => Date.parse(iso + '+08:00');
const fmt = (ms: number) => new Date(ms + 8 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
const settings = { priceDtf: 23000, priceSub120: null, priceSub160: 26000, priceSub180: null, normDtf: 240, normSubPrint: null, normPress: null };

test('10 meter x 4 menit mulai 11.40 selesai 13.20 (melewati istirahat)', () => {
  assert.equal(fmt(addWorkSeconds(wita('2026-11-10T11:40:00'), 10 * 240)), '2026-11-10 13:20');
});
test('melewati jam tutup dan Minggu', () => {
  assert.equal(fmt(addWorkSeconds(wita('2026-11-14T15:30:00'), 3600)), '2026-11-16 09:30'); // Sabtu -> Senin
  assert.equal(effectiveSeconds(wita('2026-11-10T11:00:00'), wita('2026-11-10T14:00:00')), 7200);
});
test('hari kerja memakai WITA', () => {
  assert.equal(localDay(Date.parse('2026-11-10T17:00:00Z')), '2026-11-11');
});
test('harga DTF maklon 23.000 per meter', () => {
  const items = buildItems({ service: 'dtfm', meter: 10 }, settings);
  assert.equal(totalOf(items), 230000);
});
test('harga retail bertingkat per ukuran: 1-11, 12-36, 37 ke atas', () => {
  assert.deepEqual([tier(11), tier(12), tier(36), tier(37)], [0, 1, 1, 2]);
  assert.equal(totalOf(buildItems({ service: 'dtfr', qty: { 'DTF C': 12 } }, settings)), 276000);
  assert.equal(totalOf(buildItems({ service: 'dtfr', qty: { 'DTF C': 11, 'DTF A': 37 } }, settings)), 11 * 25000 + 37 * 7000);
});
test('panjang film memilih orientasi paling hemat pada lebar 58 cm', () => {
  assert.equal(filmCm(RETAIL['DTF C'], 1), 30); // 42 x 30: lebar 42, panjang 30
  assert.equal(filmCm(RETAIL['DTF D'], 1), 59); // lebar 59 > 58, harus diputar
});
test('input tidak sah ditolak; harga sublim yang belum diatur tidak boleh dipakai', () => {
  assert.throws(() => buildItems({ service: 'dtfm', meter: 0 }, settings), /Panjang/);
  assert.throws(() => buildItems({ service: 'dtfm', meter: 1.005 }, settings), /desimal/);
  assert.throws(() => buildItems({ service: 'dtfr', qty: { 'DTF A': 1.5 } }, settings), /bulat/);
  assert.throws(() => buildItems({ service: 'dtfr', qty: {} }, settings), /minimal/);
  assert.throws(() => buildItems({ service: 'sub', meter: 5, width: 'priceSub120' }, settings), /belum diatur/);
  assert.equal(totalOf(buildItems({ service: 'sub', meter: 5, width: 'priceSub160' }, settings)), 130000);
});
test('konstanta di frontend sama dengan aturan server', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  for (const [k, d] of Object.entries(RETAIL)) assert.ok(app.includes(`'${k}':{s:'${d.s}',w:${d.w},l:${d.l},p:[${d.p.join(',')}]}`), k);
  for (const t of [...FILE_CHECKS, ...QC_CHECKS.dtf, ...QC_CHECKS.sub]) assert.ok(app.includes(`'${t}'`), t);
  for (const s of Object.values(MORNING).flat()) for (const t of s.checks) assert.ok(app.includes(`'${t}'`), t);
});
test('hash password: salt acak dan verifikasi', async () => {
  const a = await hashPassword('Rahasia12345');
  const b = await hashPassword('Rahasia12345');
  assert.notEqual(a.hash, b.hash);
  assert.equal(await verifyPassword('Rahasia12345', a.hash, a.salt, a.iter), true);
  assert.equal(await verifyPassword('rahasia12345', a.hash, a.salt, a.iter), false);
  assert.ok(passwordProblem('pendek1'));
});

test('setiap menu di server punya halaman di app.js (tidak ada halaman yang hilang)', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  for (const page of [...GRANTABLE, 'atur', 'pengguna', 'akses', 'data', 'akun', 'masuk']) assert.ok(app.includes('V.' + page + '='), 'halaman hilang: ' + page);
});

test('pencarian customer Input Order: kode, nama tahan salah ketik, dan nomor HP', async () => {
  const file = '../public/match.js';
  await import(file); // skrip browser biasa: mendaftarkan globalThis.SDPMatch
  const { rankCustomers } = (globalThis as any).SDPMatch;
  const list = [
    { code: 'CUS-00012', name: 'Halo Sablon', wa: '6281234567890', last_visit: '2026-11-01', active: 1 },
    { code: 'CUS-00013', name: 'Mala Konveksi', wa: '' },
    { code: 'CUS-00014', name: 'Sablon Jaya Abadi', wa: '' },
    { code: 'BR-0012', name: 'Jersey Lain', wa: '0812' },
  ];
  const names = (q: string) => rankCustomers(list, q).map((c: any) => c.name);
  assert.ok(names('hal mala').includes('Halo Sablon'));
  assert.equal(names('hlo sablon')[0], 'Halo Sablon');
  assert.equal(names('sabln jaya')[0], 'Sablon Jaya Abadi');
  assert.deepEqual(names('cus12'), ['Halo Sablon']);
  assert.deepEqual(names('CUS-00012'), ['Halo Sablon']);
  assert.deepEqual(names('br12'), ['Jersey Lain']);
  assert.equal(names('081234567890')[0], 'Halo Sablon');
  assert.deepEqual(names('zzzz'), []);
  assert.equal(names('')[0], 'Halo Sablon'); // kosong = kunjungan terbaru dulu
  const big = Array.from({ length: 3000 }, (_, i) => ({ code: 'CUS-' + String(i).padStart(5, '0'), name: 'Customer ' + i.toString(36) + ' Sablon ' + (i * 7919).toString(36), wa: '0811' + i }));
  rankCustomers(big, 'x');
  const t = performance.now();
  for (let i = 0; i < 10; i++) rankCustomers(big, 'custmer sabln');
  assert.ok((performance.now() - t) / 10 < 50, '3000 customer dicari di bawah 50 ms');
});

import { qtyFromWeight, needsNote } from '../src/lib/cycle.ts';
test('Cycle Count: PET film 8 kg = 70 m, powder dan tinta dari berat bersih', () => {
  assert.equal(qtyFromWeight({ method: 'timbang', tare_g: 1000, ref_qty: 10, ref_g: 1000 }, 8000), 70);
  assert.equal(qtyFromWeight({ method: 'timbang', tare_g: 1000, ref_qty: 10, ref_g: 1000 }, 1000), 0);
  assert.equal(qtyFromWeight({ method: 'timbang', tare_g: 1000, ref_qty: 10, ref_g: 1000 }, 900), null);
  assert.equal(qtyFromWeight({ method: 'timbang', tare_g: 200, ref_qty: 1000, ref_g: 1000 }, 5150), 4950);
  assert.equal(qtyFromWeight({ method: 'timbang', tare_g: 85, ref_qty: 1000, ref_g: 1120 }, 645), 500); // tinta berat jenis 1,12
  assert.equal(needsNote(100, 98), false);
  assert.equal(needsNote(100, 97), true);
  assert.equal(needsNote(0, 1), true);
});
import { filmReport, orderFilmParts } from '../src/lib/film.ts';
import { printMeter } from '../src/domain.ts';
test('PET film: area desain jadi yield, kelebihan area print jadi margin cetak', () => {
  const extra = (m: number) => m + 0.04;
  assert.deepEqual(orderFilmParts({ meter: 2, film_m: 2.1, rework_m: null }, { yield: 0, margin: 0 }, extra), [{ label: 'Produksi', qty: 2 }, { label: 'Margin cetak', qty: 0.1 }]);
  // test print 10 cm sudah dicatat sebagai yield order ini
  assert.deepEqual(orderFilmParts({ meter: 2, film_m: 2.1, rework_m: null }, { yield: 0.1, margin: 0 }, extra), [{ label: 'Produksi', qty: 1.9 }, { label: 'Margin cetak', qty: 0.1 }]);
  assert.deepEqual(orderFilmParts({ meter: 2, film_m: 2.1, rework_m: 0.5 }, { yield: 1.5, margin: 0.1 }, extra), [{ label: 'Produksi', qty: 0.5 }, { label: 'Margin cetak', qty: 0.04 }]);
});
test('PET film: area print tidak boleh lebih kecil dari area desain', () => {
  assert.equal(printMeter('dtf', 2, 2.04, undefined), 2.04);
  assert.equal(printMeter('dtf', 2, 2.04, 2.1), 2.1);
  assert.throws(() => printMeter('dtf', 2, 2.04, 1.9));
  assert.throws(() => printMeter('sub', 2, 2, 2.1));
});
test('PET film: laporan per batch seimbang (GR = yield + internal + reject + selisih + sisa)', () => {
  const lots = [{ lot_code: 'B1-01', sku_code: 'F', batch: 'B1', qty_initial: 100, qty_left: 97, bin: 'A1-01', status: 'tersedia', supplier: 'S', received_at: 1 }];
  const e = (type: string, qty: number) => ({ lot_code: 'B1-01', type, qty, at: 1 });
  const r = filmReport(lots, [e('GR', 100), e('Test PET film baru', -0.45), e('Cek nozzle', -0.2), e('Produksi', -2), e('Margin cetak', -0.1), e('Produksi', 0.25), e('Reject', -0.25)], ['B1-01']);
  const b = r.batches[0];
  assert.equal(b.running, true);
  assert.deepEqual([b.yield, b.internal, b.reject, b.selisih], [1.75, 0.75, 0.25, 0]);
  assert.equal(Math.round((b.used + b.left) * 1000) / 1000, 99.75); // 0,25 m belum tercatat: tampil sebagai selisih saat roll habis
});

test('titik pengajuan tinta / powder: aman, perlu pengajuan, habis', async () => {
  const { reorderStatus } = await import('../src/lib/supply.ts');
  assert.equal(reorderStatus(4, 3), 'aman');
  assert.equal(reorderStatus(3, 3), 'ajukan');
  assert.equal(reorderStatus(1, 1), 'ajukan');
  assert.equal(reorderStatus(0, 1), 'kosong');
  assert.equal(reorderStatus(0, 0), null);
  assert.equal(reorderStatus(2, null), null);
});

test('layar web tidak memakai nama yang tidak didefinisikan (mis. FILM_PARTS di Analisis)', () => {
  // TypeScript 7 tidak punya API JS: jalankan tsc dan ambil error "Cannot find name".
  const tsc = new URL('../node_modules/typescript/bin/tsc', import.meta.url).pathname;
  const r = spawnSync(process.execPath, [tsc, '--ignoreConfig', '--allowJs', '--checkJs', '--noEmit', '--target', 'es2022', '--lib', 'es2022,dom',
    'public/config.js', 'public/match.js', 'public/app.js'], { encoding: 'utf8' });
  const globals = ['SDPMatch']; // dipasang match.js lewat window
  const missing = (r.stdout + r.stderr).split('\n').filter((l) => /TS2304|TS2552/.test(l)).filter((l) => !globals.some((g) => l.includes(`'${g}'`)));
  assert.ok(r.stdout.length + r.stderr.length > 0 || r.status === 0, 'tsc tidak berjalan');
  assert.deepEqual(missing, []);
});
test('baseline tinta otomatis dari loading berurutan: isi botol / cm hasil cetak', async () => {
  const { inkBaselines } = await import('../src/lib/supply.ts');
  const loads = [
    { lot_code: 'A-01', batch: 'A', qty_initial: 1000, loaded_at: 100, result: 'habis' },
    { lot_code: 'A-02', batch: 'A', qty_initial: 1000, loaded_at: 200, result: 'rak' }, // kembali ke rak: bukan habis, dilewati
    { lot_code: 'A-02', batch: 'A', qty_initial: 1000, loaded_at: 300, result: null },
  ];
  const printed = [{ at: 150, cm: 5000 }, { at: 199, cm: 3000 }, { at: 250, cm: 999 }, { at: 400, cm: 1 }];
  const b = inkBaselines(loads, printed);
  assert.equal(b.list.length, 1);
  assert.deepEqual([b.qty, b.cm, b.perCm, b.perM, b.n], [1000, 8000, 0.125, 12.5, 1]);
  assert.equal(inkBaselines(loads.slice(2), printed).perCm, null); // satu loading saja: belum ada baseline
});
test('papan kapasitas hari ini memakai jam cetak sebenarnya; jam tanpa cetak hangus (src dan Code.gs sama)', async () => {
  const { board, days } = await import('../src/lib/capacity.ts');
  const { loadGas } = await import('./gas-harness.mjs' as string);
  const gas = loadGas().context;
  const cfg = { cal: { offsetMin: 480, blocks: [[540, 720], [780, 1290]] as [number, number][], closedWeekdays: [0] }, norms: { dtf: 240, subp: null, cal: null }, pct: 90, holdMin: 60, finDtf: 10, finSub: 10 };
  const job = (id: number, status: string, meter: number, s: string | null, f: string | null) => ({ id, order_no: 'DTF-' + id, service: 'dtf' as const, status, stage: 'dtf' as const, meter, rework_m: null, priority: 0,
    approved_at: null, started_at: s ? wita('2026-12-29T' + s) : null, created_at: wita('2026-12-29T09:00:00') + id, finished_at: f ? wita('2026-12-29T' + f) : null, paid: true, customer_name: 'U', slot_at: null, deadline: null });
  const both = (jobs: any[], at: string, c: any = cfg) => {
    const t = wita('2026-12-29T' + at), a = board(jobs, t, c), d = days(jobs, t, c);
    assert.deepEqual(JSON.parse(JSON.stringify(gas.board_(jobs, t, c))), JSON.parse(JSON.stringify(a)));
    assert.deepEqual(JSON.parse(JSON.stringify(gas.days_(jobs, t, c))), JSON.parse(JSON.stringify(d)));
    assert.equal(a[0].free, d[0].free);
    const total = a[0].segs.reduce((x, s) => x + s.meter, 0);
    assert.ok(Math.abs(total - a[0].capacity) < 0.5, 'jumlah kotak = kapasitas: ' + total + ' / ' + a[0].capacity);
    return a[0];
  };
  const shape = (r: any) => r.segs.map((s: any) => s.kind + ' ' + fmt(s.start).slice(11) + '-' + fmt(s.end).slice(11));
  // Belum ada cetak sampai jam 11: 2 jam hangus.
  let r = both([], '11:00:00');
  assert.deepEqual(shape(r), ['lost 09:00-11:00', 'free 11:00-21:30']);
  assert.equal(r.first, null); assert.equal(r.lost, 27); assert.equal(r.free, 128.3);
  // Data DTF Pro 29 Des: cetak pertama 11.19, dua order, lalu order berjalan mulai 13.36 dan satu antri.
  const real = [job(1, 'selesai', 3.2, '11:19:58', '11:33:52'), job(2, 'selesai', 1.24, '11:37:30', '11:52:27'), job(3, 'antrian', 0.61, null, null), job(4, 'produksi', 3.6, '13:36:49', null)];
  r = both(real, '13:42:00');
  assert.deepEqual(shape(r).slice(0, 4), ['lost 09:00-11:19', 'done 11:19-11:52', 'lost 11:52-13:36', 'run 13:36-13:51']);
  assert.deepEqual([r.segs[1].count, r.segs[1].printed, fmt(r.first!).slice(11)], [2, 4.4, '11:19']);
  // Maintenance yang sudah selesai tampil sebagai maintenance, bukan hangus; yang berjalan mengurangi sisa.
  const at = (x: string) => wita('2026-12-29T' + x);
  r = both([job(1, 'selesai', 3, '11:00:00', '11:15:00')], '11:20:00', { ...cfg, down: { dtf: [{ start: at('09:00:00'), end: at('10:58:00'), open: false }] } });
  assert.deepEqual(shape(r).slice(0, 2), ['down 09:00-10:58', 'done 11:00-11:15']);
  r = both([job(1, 'produksi', 3, '10:00:00', null)], '10:10:00', { ...cfg, down: { dtf: [{ start: at('10:05:00'), end: at('10:40:00'), open: true }] } });
  assert.ok(r.segs.some((s) => s.kind === 'down') && r.segs.some((s) => s.kind === 'run'));
  // Order semalam yang baru selesai pagi: mesin terhitung bekerja sejak buka.
  r = both([{ ...job(1, 'selesai', 30, null, '10:04:00'), started_at: wita('2026-12-28T20:26:00') }], '10:05:00');
  assert.equal(shape(r)[0], 'done 09:00-10:04');
});
test('papan bergulir: riwayat hari lalu, hari libur, dan jadwal ke depan (src dan Code.gs sama)', async () => {
  const { board, boardRange } = await import('../src/lib/capacity.ts');
  const { loadGas } = await import('./gas-harness.mjs' as string);
  const gas = loadGas().context, now = wita('2026-12-30T10:00:00');
  const cfg: any = { cal: { offsetMin: 480, blocks: [[540, 720], [780, 1290]], closedWeekdays: [0] }, norms: { dtf: 240, subp: 180, cal: 120 }, pct: 100, holdMin: 120, finDtf: 30, finSub: 60,
    dtfHist: [{ day: '2000-01-01', s: 240 }, { day: '2026-12-29', s: 480 }, { day: '2026-12-30', s: 240 }],
    down: { dtf: [{ start: wita('2026-12-28T15:00:00'), end: wita('2026-12-28T16:00:00'), open: false }] } };
  const job = (id: number, status: string, meter: number, s: string | null, f: string | null) => ({ id, order_no: 'DTF-' + id, service: 'dtf' as const, status, stage: 'dtf' as const, meter, rework_m: null, priority: 0,
    approved_at: null, started_at: s ? wita(s) : null, created_at: wita('2026-12-27T09:00:00') + id, finished_at: f ? wita(f) : null, paid: true, customer_name: 'Toko ' + id });
  const jobs: any[] = [
    job(1, 'selesai', 5, '2026-12-27T10:00:00', '2026-12-27T10:30:00'), // Minggu, hari libur
    job(2, 'selesai', 8, '2026-12-28T09:00:00', '2026-12-28T10:00:00'), job(3, 'selesai', 20, '2026-12-28T21:00:00', '2026-12-29T09:30:00'), // melewati malam
    job(4, 'selesai', 3, '2026-12-29T13:00:00', '2026-12-29T13:30:00'), job(5, 'antrian', 200, null, null)];
  const rows = boardRange(jobs, now, cfg, '2026-12-26', 12);
  assert.deepEqual(JSON.parse(JSON.stringify(gas.boardRange_(jobs, now, cfg, '2026-12-26', 12))), JSON.parse(JSON.stringify(rows)));
  const d = Object.fromEntries(rows.filter((r) => r.machine === 'dtf').map((r) => [r.day, r])), kinds = (r: any) => r.segs.map((s: any) => s.kind).join();
  assert.equal(Object.keys(d).length, 12);
  assert.equal(kinds(d['2026-12-26']), 'lost'); assert.equal(d['2026-12-26'].first, null);
  assert.equal(d['2026-12-27'].closed, true); assert.equal(d['2026-12-27'].printed, 5);
  assert.equal(kinds(d['2026-12-28']), 'done,lost,down,lost,run'); assert.equal(d['2026-12-28'].segs[4].customer, 'Toko 3');
  assert.equal(fmt(d['2026-12-28'].segs[4].end!).slice(11), '21:30');
  assert.deepEqual([d['2026-12-28'].printed, d['2026-12-29'].printed], [8, 23]);
  assert.deepEqual(d['2026-12-29'].segs.filter((s) => s.jobs).flatMap((s) => s.jobs!.map((x) => x.name + ' ' + x.meter)), ['Toko 3 20', 'Toko 4 3']);
  assert.deepEqual(d['2026-12-27'].segs[0].jobs!.map((x) => x.no), ['DTF-1']);
  // Kapasitas tiap hari memakai setting hari itu: 4, 8, lalu 4 menit per meter.
  assert.deepEqual([d['2026-12-28'].capacity, d['2026-12-29'].capacity, d['2026-12-30'].capacity], [172.5, 86.3, 172.5]);
  // Hari ini dan ke depan sama dengan papan biasa.
  for (const b of board(jobs, now, cfg).filter((r) => r.machine === 'dtf' && d[r.day])) assert.deepEqual(d[b.day].segs, b.segs);
  assert.equal(kinds(d['2026-12-31']), 'late,free'); assert.equal(d['2027-01-03'].closed, true); assert.equal(kinds(d['2027-01-06']), 'free');
});
test('setting DTF harian: riwayat per hari menjaga kapasitas periode lama (src dan Code.gs sama)', async () => {
  const { dtfModeSave, dtfMode, periodCapacity } = await import('../src/lib/capacity.ts');
  const { loadGas } = await import('./gas-harness.mjs' as string);
  const gas = loadGas().context;
  const s = { normDtf: 240, normDtf1: 240, normDtf2: 480 };
  let raw: Record<string, string> = {};
  const pick = (preset: 1 | 2, day: string) => { raw = { ...raw, ...dtfModeSave(raw, s, day, { preset, day, by: 'OP', at: 1 }) }; };
  pick(2, '2026-12-29'); pick(2, '2026-12-30'); pick(2, '2026-12-31'); pick(1, '2026-12-31');
  assert.equal(raw.normDtf, '240');
  const hist = JSON.parse(raw.dtf_mode).hist;
  assert.deepEqual(hist, [{ day: '2000-01-01', s: 240 }, { day: '2026-12-29', s: 480 }, { day: '2026-12-31', s: 240 }]);
  assert.equal(dtfMode(raw, s, '2026-12-31').chosen, true);
  assert.equal(dtfMode(raw, s, '2027-01-01').chosen, false);
  const cfg: any = { cal: { offsetMin: 480, blocks: [[540, 720], [780, 1290]], closedWeekdays: [0] }, norms: { dtf: 240, subp: null, cal: null }, dtfHist: hist };
  const a = wita('2026-12-28T00:00:00'), b = wita('2027-01-01T00:00:00'); // Senin s.d. Kamis: 4, 8, 8, 4 menit per meter
  assert.equal(periodCapacity('dtf', a, b, cfg), 172.5 * 3);
  assert.equal(gas.periodCapacity_('dtf', a, b, cfg), 172.5 * 3);
});
