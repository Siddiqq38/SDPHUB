import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
