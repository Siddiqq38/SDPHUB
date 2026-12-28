// Memeriksa kesiapan pindah: SQL ekspor dari harness dimuat ke Postgres (skema asli), lalu hash password diverifikasi
// oleh kode server Supabase. Jalankan setelah uji alur mode spreadsheet, selama harness masih hidup.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { verifyPassword } from '../src/lib/auth.ts';
import { loadGas } from './gas-harness.mjs';
import { calendarOf } from '../src/core.ts';
import { board, days, downWindows, expectedEnd, plan, readyFor, slaDue, suggestShifts } from '../src/lib/capacity.ts';
import { allocate } from '../src/lib/materials.ts';
import { report } from '../src/lib/analytics.ts';
import { qtyFromWeight, needsNote, CC_TOLERANCE_PCT } from '../src/lib/cycle.ts';
import { REORDER_SEED, reorderStatus, supplyRank, PER_M_HINT, AUTO_USE, NO_INK, actualPerM } from '../src/lib/supply.ts';
import { MORNING, RETAIL, ACCESS_DEFAULT, GRANTABLE, ROLES, FILE_CHECKS, QC_CHECKS } from '../src/domain.ts';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:8788';
const sql = await (await fetch(BASE + '/__export')).text();
const db = new PGlite({ extensions: { citext }, parsers: { 20: Number, 1700: Number } });
for (const f of ['0001_schema.sql', '0002_seed_config.sql', '0003_inventory.sql', '0004_materials.sql', '0005_daily.sql', '0006_customers.sql', '0007_slot_termin.sql', '0008_goods_issue.sql', '0009_film_margin.sql', '0010_bins_rak_a1.sql', '0011_cycle_count.sql', '0012_film_flow.sql', '0013_customer_segment.sql', '0014_payment_moka_ref.sql', '0015_moka_notes.sql', '0016_moka_orders.sql', '0017_sku_kind.sql', '0018_supply_loads.sql', '0019_gr_pack.sql', '0020_curing_lepas_mesin.sql', '0021_moka_maklon_meter.sql', '0022_maklon_dtf_cm.sql', '0023_kpi_notes.sql', '0024_safety_stock.sql', '0025_maintenance.sql', '0027_hard_cleaner.sql']) await db.exec(readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8'));
await db.exec(sql);
for (const t of ['users', 'customers', 'orders', 'payments', 'skus', 'bins', 'lots', 'stock_ledger', 'shift_reports', 'qc_reports', 'logs', 'files', 'audit_log', 'cc_baselines', 'cycle_counts', 'cycle_lines']) {
  const n = (await db.query(`SELECT COUNT(*) n FROM ${t}`)).rows[0].n;
  const expected = sql.split('\n').filter((l) => l.startsWith(`INSERT INTO ${t} (`)).length;
  assert.equal(n, t === 'skus' ? Math.max(14, expected) : expected, t);
  console.log(`  ok   ${t}: ${n} baris`);
}
const admin = (await db.query("SELECT * FROM users WHERE code = 'master1'")).rows[0];
assert.equal(await verifyPassword('Final12345xyz', admin.pass_hash, admin.pass_salt, Number(admin.pass_iter)), true);
console.log('  ok   password dari spreadsheet berlaku di server Supabase');
await db.query("INSERT INTO customers (code,name,wa,source,status,created_at) VALUES ('X-1','x','1','Tigalapan Kaos','aktif',1)");
console.log('  ok   penomoran id berlanjut setelah impor');
assert.equal((await db.query('SELECT used_at FROM bootstrap')).rows[0].used_at > 0, true);
console.log('  ok   bootstrap terkunci setelah impor');

// Aturan di Code.gs harus sama dengan src/domain.ts
const { context: g } = loadGas();
const plain = (v) => JSON.parse(JSON.stringify(v));
assert.deepEqual(plain(g.ROLES), [...ROLES]);
assert.deepEqual(plain(g.GRANTABLE), [...GRANTABLE]);
assert.deepEqual(plain(g.ACCESS_DEFAULT), ACCESS_DEFAULT);
assert.deepEqual(plain(g.REORDER_SEED_), REORDER_SEED);
assert.deepEqual(plain(g.PER_M_HINT_), PER_M_HINT);
assert.equal(g.AUTO_USE_, AUTO_USE);
assert.equal(g.NO_INK_, NO_INK);
for (const [a, b] of [[1000, 100.45], [1000, 0], [500, 37]]) assert.equal(g.actualPerM_(a, b), actualPerM(a, b));
for (const [p, r] of [[0, 3], [1, 3], [3, 3], [4, 3], [2, 1], [1, 1], [0, 1], [5, null], [5, 0]]) assert.equal(g.reorderStatus_(p, r), reorderStatus(p, r), JSON.stringify([p, r]));
for (const [c, u, m] of [['SDP-DTF-INK-WH', 'ml', 'dtf'], ['SDP-DTF-INK-CY', 'ml', 'dtf'], ['SDP-DTF-CLN-01', 'ml', 'dtf'], ['SDP-DTF-PWD-01', 'gram', 'dtf'], ['SDP-SUB-INK-BK', 'ml', 'subp'], ['SDP-SUB-PPR-01', 'meter', 'subp'], ['SDP-SUB-TSU-01', 'meter', 'cal']]) assert.equal(g.supplyRank_(c, u, m), supplyRank(c, u, m), c);
const { isSupply } = await import('../src/lib/supply.ts');
for (const k of [{ code: 'SDP-DTF-FLM-60', unit: 'meter', machine: 'dtf', kind: 'rm' }, { code: 'SDP-SUB-PPR-01', unit: 'meter', machine: 'subp', kind: 'rm' }, { code: 'SDP-SUB-TSU-01', unit: 'meter', machine: 'cal', kind: 'rm' }, { code: 'KIM001', unit: 'meter', machine: 'cal', kind: 'rm' }, { code: 'SDP-SUB-INK-CY', unit: 'ml', machine: 'subp', kind: 'rm' }, { code: 'X-FG', unit: 'pcs', machine: 'dtf', kind: 'fg' }]) assert.equal(g.isSupply_(k), isSupply(k), k.code);
for (const [k, d] of Object.entries(RETAIL)) assert.deepEqual(plain(g.RETAIL[k]), { w: d.w, l: d.l, p: d.p });
assert.equal(g.FILE_CHECK_COUNT, FILE_CHECKS.length);
assert.deepEqual(plain(g.QC_CHECK_COUNT), { dtf: QC_CHECKS.dtf.length, sub: QC_CHECKS.sub.length });
for (const [m, steps] of Object.entries(MORNING)) {
  assert.deepEqual(plain(g.MORNING_TEXT[m]), steps.flatMap((s) => s.checks));
  assert.deepEqual(plain(g.MORNING[m]), [steps.flatMap((s) => s.checks).length, steps.filter((s) => s.photo).map((s) => s.photo)]);
}
console.log('  ok   aturan Code.gs sama dengan server');
{
  const { isDtfLine } = await import('../src/routes/moka.ts');
  for (const [item_name, category_name] of [['MAKLON DTF', 'MAKLON DTF'], ['DTF A', 'STICKER'], ['DTF LOGO', 'STICKER'], ['DEFECT DTF', 'REJECT'], ['BUNDLING DEFECT DTF', 'Bundle_Package'], ['KAOS HITAM L', 'COMBED 24S'], ['COMBED 24S PDK A DTF', 'REJECT+DTF'], ['DTFX', 'X'],
    ['TINTA DTF BLACK', 'DTF RAW MATERIAL'], ['PET FILM DTF 60 CM', 'X'], ['CAIRAN CLEANING DTF', 'X'], ['DTF A (int)', 'STICKER'], ['DTF CUSTOM (int)', 'STICKER CUSTOM'], ['MAKLON DTF', 'DTF JASA']])
    assert.equal(g.mokaIsDtf_({ item_name, category_name }), isDtfLine({ item_name, category_name }), item_name);
  for (const c of [{ item_name: 'Barang X', sku: 'SDP-DTF-FG-A' }, { item_name: 'Barang Y', sku: 'SDP-DTF-INK-WH' }, { item_name: 'Kaos', sku: 'KAOS-01' }])
    assert.equal(g.mokaIsDtf_(c), isDtfLine(c), JSON.stringify(c));
  assert.equal(isDtfLine({ item_name: 'TINTA DTF BLACK', category_name: 'DTF RAW MATERIAL', sku: 'SDP-DTF-INK-BK' }), false);
  assert.equal(isDtfLine({ item_name: 'Barang X', sku: 'SDP-DTF-FG-A' }), true);
  console.log('  ok   saringan item DTF Moka Code.gs sama dengan server');
  const { mokaItems, mokaPaid } = await import('../src/routes/moka.ts');
  const lines = [{ name: 'MAKLON DTF', qty: 235, net: 54050 }, { name: 'DTF A', qty: 13, net: 117000 }, { name: 'dtf logo', qty: 40, net: 180000 }, { name: 'DTF D', qty: 3, net: 135000, refunded: 1 }, { name: 'DTF HURUF', qty: 7, net: 14000 }, { name: 'DTF B', qty: 2, net: 0, refunded: 2 }];
  assert.deepEqual(plain(g.mokaItems_(lines)), mokaItems(lines));
  {
    // Item Moka ke SKU: kolom SKU di Moka, lalu nama tanpa "(int)"; SKU tambahan dari Master SKU ikut dikenali.
    const skus = [{ code: 'SDP-DTF-MKL-CM', name: 'MAKLON DTF' }, { code: 'SDP-DTF-FG-A', name: 'DTF A' }, { code: 'SDP-DTF-FG-LOGO', name: 'DTF LOGO' }, { code: 'SDP-DTF-FG-HRF', name: 'DTF HURUF' }];
    const l2 = [{ name: 'DTF A (int)', qty: 3, net: 21000 }, { name: 'Logo kecil', qty: 4, net: 20000, sku: 'SDP-DTF-FG-LOGO' }, { name: 'DTF HURUF (INT)', qty: 2, net: 14000 }, { name: 'DTF CUSTOM (int)', qty: 1, net: 30000 }, { name: 'Jasa', qty: 2.5, net: 57500, sku: 'SDP-DTF-MKL-CM' }];
    const want = mokaItems(l2, skus);
    assert.deepEqual(plain(g.mokaItems_(l2, skus)), want);
    assert.deepEqual(want.items.map((i) => [i.name, i.sku ?? null, i.meter > 0]), [['DTF A', 'SDP-DTF-FG-A', true], ['DTF Logo', 'SDP-DTF-FG-LOGO', true], ['DTF HURUF (INT)', 'SDP-DTF-FG-HRF', false], ['DTF CUSTOM (int)', null, false], ['DTF maklon per meter', 'SDP-DTF-MKL-CM', true]]);
    assert.equal(want.unknown, 2); assert.equal(want.type, 'maklon');
    // MAKLON DTF di Moka dalam cm: qty 250 = 2,5 m, harga per meter = net / meter.
    for (const l of [[{ name: 'MAKLON DTF', qty: 250, net: 57500, sku: 'SDP-DTF-MKL-CM' }], [{ name: 'MAKLON DTF', qty: 500, net: 115000 }], [{ name: 'MAKLON DTF', qty: 3, net: 0 }]]) assert.deepEqual(plain(g.mokaItems_(l, skus)), mokaItems(l, skus));
    assert.deepEqual(mokaItems([{ name: 'MAKLON DTF', qty: 250, net: 57500 }], skus).items[0], { name: 'DTF maklon per meter', qty: 2.5, unit: 'meter', price: 23000, meter: 2.5, sku: 'SDP-DTF-MKL-CM' });

    console.log('  ok   item Moka ke SKU (kolom SKU, nama tanpa "(int)") Code.gs sama dengan server');
  }
  for (const p of [{ total_collected: 100, payment_type: 'cash' }, { total_collected: 100, payment_type: 'invoice', invoice_payment_records: [{ amount_received: 60 }] }, { total_collected: 100, payment_type: 'invoice', invoice_payment_records: [{ amount_received: 60 }, { amount_received: 40 }] }, { total_collected: 0 }, { total_collected: 100, is_refunded: true }])
    assert.equal(g.mokaPaid_(p), mokaPaid(p), JSON.stringify(p));
  console.log('  ok   item order dan status lunas Moka Code.gs sama dengan server');
  {
    // setup(): order Moka lama (tanpa file) dihitung ulang dalam meter, terisi otomatis, dan yang lunas masuk antrian.
    const T = { orders: [{ id: 6, source: 'Moka', created_by: 'MOKA', status: 'bayar', file_ref: '', file_key: null, moka_ref: '1220110', total: 92000, meter: 0.04, files: 1, film_m: 0.08, items: '[]', type: 'maklon' },
      { id: 7, source: 'Moka', created_by: 'MOKA', status: 'produksi', file_ref: '', moka_ref: '1220111', total: 23000, meter: 0.01, items: '[]' },
      { id: 8, source: 'Moka', created_by: 'MOKA', status: 'antrian', type: 'maklon', file_ref: 'Y', moka_ref: 'C500', total: 115000, meter: 500, film_m: 500, items: '[]', started_at: null, rework_m: null }],
      moka_notes: [{ payment_no: '1220110', customer: 'MK38 AHMAD ASSIDIK DC', items: JSON.stringify([{ name: 'MAKLON DTF', qty: 400, net: 92000 }]) }, { payment_no: '1220111', customer: 'X', items: JSON.stringify([{ name: 'MAKLON DTF', qty: 100, net: 23000 }]) },
        { payment_no: 'C500', customer: 'Y', dtf_total: 115000, items: JSON.stringify([{ name: 'MAKLON DTF', qty: 500, net: 115000 }]) }],
      payments: [{ order_id: 6, amount: 92000 }] };
    const fake = { all: (t) => T[t], filter: (t, f) => T[t].filter(f), find: (t, f) => T[t].find(f), update: (t, r, patch) => Object.assign(r, patch) };
    assert.equal(g.mokaRelease_(fake), 1);
    const [a, b] = T.orders;
    assert.deepEqual([a.status, a.meter, a.film_m, a.files, a.file_ref, JSON.parse(a.items)[0].qty], ['antrian', 4, 4, 1, 'MK38 AHMAD ASSIDIK DC', 4]);
    assert.equal(b.meter, 0.01); // sudah dicetak: tidak diubah
    assert.deepEqual([T.orders[2].meter, T.orders[2].film_m], [5, 5]); // qty 500 cm yang dulu terbaca 500 m, belum dicetak: jadi 5 m
    console.log('  ok   setup() memperbaiki order Moka lama (meter, nama file, antrian)');
  }
  {
    const { soldOf } = await import('../src/lib/sold.ts');
    const orders = [{ service: 'dtf', type: 'maklon', meter: 4, status: 'antrian', created_at: Date.parse('2026-12-10T02:00:00Z') }, { service: 'dtf', type: 'maklon', meter: 1, status: 'selesai', created_at: Date.parse('2026-12-02T02:00:00Z') },
      { service: 'dtf', type: 'maklon', meter: 9, status: 'ditolak', created_at: Date.parse('2026-12-10T02:00:00Z') }, { service: 'sub', type: 'maklon', meter: 2.5, status: 'bayar', created_at: Date.parse('2026-12-10T02:00:00Z') },
      { service: 'dtf', type: 'retail', meter: 3, status: 'bayar', created_at: Date.parse('2026-12-10T02:00:00Z') }, { service: 'dtf', type: 'maklon', meter: 7, status: 'selesai', created_at: Date.parse('2026-11-30T02:00:00Z') }];
    orders.push({ service: 'dtf', type: 'retail', meter: 0.3, status: 'antrian', created_at: Date.parse('2026-12-10T03:00:00Z'), items: JSON.stringify([{ name: 'DTF A', qty: 6, sku: 'SDP-DTF-FG-A' }, { name: 'DTF Logo', qty: 4 }]) },
      { service: 'dtf', type: 'retail', meter: 0.2, status: 'ditolak', created_at: Date.parse('2026-12-10T03:00:00Z'), items: JSON.stringify([{ name: 'DTF A', qty: 50 }]) },
      { service: 'dtf', type: 'retail', meter: 0.2, status: 'selesai', created_at: Date.parse('2026-12-03T03:00:00Z'), items: [{ name: 'DTF A', qty: 2 }] });
    const skus = [{ code: 'SDP-DTF-MKL-CM', unit: 'cm' }, { code: 'SDP-SUB-MKL-M', unit: 'meter' }, { code: 'SDP-DTF-FLM-60', unit: 'meter' }, { code: 'SDP-DTF-FG-A', unit: 'pcs' }, { code: 'SDP-DTF-FG-LOGO', unit: 'pcs' }];
    const day = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(0, 10);
    const want = soldOf(orders, skus, '2026-12-10', day);
    assert.deepEqual(plain(g.soldOf_(orders, skus, '2026-12-10', day)), want);
    assert.deepEqual(want['SDP-DTF-MKL-CM'], { today: 400, month: 500, todayN: 1, monthN: 2 });
    assert.deepEqual(want['SDP-SUB-MKL-M'], { today: 2.5, month: 2.5, todayN: 1, monthN: 1 });
    assert.deepEqual(want['SDP-DTF-FG-A'], { today: 6, month: 8, todayN: 1, monthN: 2 });
    assert.deepEqual(want['SDP-DTF-FG-LOGO'], { today: 4, month: 4, todayN: 1, monthN: 1 });
    assert.equal(want['SDP-DTF-FLM-60'], undefined);
    console.log('  ok   terjual SKU jasa Code.gs sama dengan server (MAKLON DTF dalam cm)');
  }
}
{
  assert.equal(g.CC_TOLERANCE_PCT, CC_TOLERANCE_PCT);
  const bases = [{ method: 'timbang', tare_g: 1000, ref_qty: 10, ref_g: 1000 }, { method: 'timbang', tare_g: 85, ref_qty: 1000, ref_g: 1120 }, { method: 'timbang', tare_g: null, ref_qty: 1000, ref_g: 1000 }, { method: 'hitung', tare_g: null, ref_qty: null, ref_g: null }];
  for (const b of bases) for (const w of [0, 50, 85, 1000, 1234.5, 8000, 25000]) assert.equal(g.cycleQty_(b, w), qtyFromWeight(b, w), JSON.stringify([b, w]));
  for (const [a, c] of [[100, 70], [100, 98], [100, 97.9], [0, 0], [0, 1], [5000, 4950], [10, 10]]) assert.equal(g.cycleNeedsNote_(a, c), needsNote(a, c));
  console.log('  ok   konversi berat Cycle Count Code.gs sama dengan server');
}

// Jadwal kapasitas harus identik di kedua backend.
{
  const cal = calendarOf({ overtime: JSON.stringify([{ day: '2026-11-29', start: '09:00', end: '12:00' }, { day: '2026-11-27', start: '21:00', end: '23:00' }]) });
  const gcal = g.calendar_({ overtime: JSON.stringify([{ day: '2026-11-29', start: '09:00', end: '12:00' }, { day: '2026-11-27', start: '21:00', end: '23:00' }]) });
  const cfg = { cal, norms: { dtf: 240, subp: 60, cal: 90 }, pct: 90, holdMin: 120, finDtf: 30, finSub: 60 };
  const now = Date.parse('2026-11-27T02:15:00Z');
  const job = (id, extra) => ({ id, order_no: 'O' + id, service: 'dtf', status: 'antrian', stage: 'dtf', meter: 40, rework_m: null, priority: 0, approved_at: now - 1000 + id, started_at: null, created_at: now - 3600000, finished_at: null, paid: true, ...extra });
  const jobs = [job(1, { status: 'produksi', started_at: now - 600000 }), job(2, { meter: 150 }), job(3, { service: 'sub', stage: 'subp', meter: 200 }), job(4, { status: 'bayar', paid: false }), job(5, { status: 'cek', paid: false, created_at: now - 8 * 3600000 }), job(6, { status: 'qc', finished_at: now - 100, meter: 12 })];
  const gcfg = { ...cfg, cal: gcal };
  assert.deepEqual(plain(g.plan_(jobs, now, gcfg).slots), plain(plan(jobs, now, cfg).slots));
  assert.deepEqual(plain(g.days_(jobs, now, gcfg)), plain(days(jobs, now, cfg)));
  for (const [svc, m] of [['dtf', 1], ['dtf', 500], ['sub', 80]]) assert.equal(g.readyFor_(jobs, now, gcfg, svc, m), readyFor(jobs, now, cfg, svc, m));
  for (const t of [now, now + 4 * 3600000, now + 30 * 3600000]) assert.equal(g.slaDue_(t, gcal), slaDue(t, cal));
  console.log('  ok   jadwal kapasitas Code.gs sama dengan server');

  // Papan kapasitas dan usulan geser: order belum lunas tetap memakai slot.
  const at = Date.parse('2026-11-27T02:15:00Z');
  const sched = [
    job(1, { status: 'produksi', started_at: at - 600000, customer_name: 'Berjalan' }),
    job(2, { meter: 150, deadline: '2026-12-03', created_at: at - 7200000, customer_name: 'Besar' }),
    job(3, { meter: 20, deadline: '2026-11-27 17:00', created_at: at - 3600000, status: 'bayar', paid: false, customer_name: 'Mendesak' }),
    job(4, { meter: 30, status: 'bayar', paid: false, created_at: at - 1000, customer_name: 'Belum lunas' }),
    job(5, { service: 'sub', stage: 'subp', meter: 25, created_at: at - 500, customer_name: 'Sublim' }),
    job(6, { meter: 10, slot_at: at - 7300000, created_at: at - 100, customer_name: 'Sudah digeser' }),
  ];
  const shifts = suggestShifts(sched, at, cfg);
  assert.ok(shifts.length >= 1 && shifts[0].order_no === 'O3', 'usulan geser untuk order mendesak');
  assert.deepEqual(plain(g.suggestShifts_(sched, at, gcfg)), plain(shifts));
  assert.deepEqual(plain(g.board_(sched, at, gcfg)), plain(board(sched, at, cfg)));
  assert.deepEqual(plain(g.plan_(sched, at, gcfg).slots), plain(plan(sched, at, cfg).slots));
  assert.ok(plan(sched, at, cfg).slots.some((x) => x.order_no === 'O3' && x.hold) && plan(sched, at, cfg).slots.some((x) => x.order_no === 'O4' && x.hold) && !plan(sched, at, cfg).slots.some((x) => x.order_no === 'O2' && x.hold), 'belum lunas tetap menahan slot');
  console.log('  ok   papan kapasitas dan usulan geser Code.gs sama dengan server');
  // Maintenance mesin: mesin berhenti, order yang sedang dicetak tertahan, antrian bergeser.
  const rows = [{ machine: 'dtf', started_at: at - 1800000, ended_at: null, est_min: 120 }, { machine: 'dtf', started_at: at - 5400000, ended_at: at - 4800000, est_min: 30 }, { machine: 'cal', started_at: at - 7200000, ended_at: null, est_min: 30 }];
  const down = downWindows(rows, at, cal), dcfg = { ...cfg, down }, gdcfg = { ...gcfg, down: g.downWindows_(rows, at, gcal) };
  assert.deepEqual(plain(gdcfg.down), plain(down));
  for (const r of rows) assert.equal(g.expectedEnd_(r, at, gcal), expectedEnd(r, at, cal));
  assert.ok(down.cal[0].end >= at + 15 * 60000 - 1, 'maintenance lewat perkiraan: paling cepat 15 menit lagi');
  const pd = plan(sched, at, dcfg).slots, p0 = plan(sched, at, cfg).slots;
  assert.ok(pd.find((x) => x.order_no === 'O1').end > p0.find((x) => x.order_no === 'O1').end, 'order berjalan tertahan maintenance');
  assert.ok(pd.filter((x) => x.machine === 'dtf' && x.order_no !== 'O1').every((x) => x.start >= down.dtf.find((w) => w.open).end), 'antrian DTF mulai setelah maintenance');
  assert.deepEqual(plain(g.plan_(sched, at, gdcfg).slots), plain(pd));
  assert.deepEqual(plain(g.days_(sched, at, gdcfg)), plain(days(sched, at, dcfg)));
  assert.deepEqual(plain(g.board_(sched, at, gdcfg)), plain(board(sched, at, dcfg)));
  assert.ok(board(sched, at, dcfg).some((d) => d.machine === 'dtf' && d.segs.some((x) => x.kind === 'down')), 'papan menampilkan maintenance');
  assert.equal(g.readyFor_(sched, at, gdcfg, 'dtf', 5), readyFor(sched, at, dcfg, 'dtf', 5));
  console.log('  ok   maintenance mesin di jadwal Code.gs sama dengan server');

  const skus = [{ code: 'F1', machine: 'dtf', unit: 'meter' }, { code: 'P1', machine: 'subp', unit: 'meter' }, { code: 'K1', machine: 'cal', unit: 'meter' }, { code: 'K2', machine: 'cal', unit: 'meter' }, { code: 'SDP-SUB-TSU-01', machine: 'cal', unit: 'meter' }];
  const lot = (code, sku, left, initial, at) => ({ lot_code: code, sku_code: sku, bin: 'A1', status: 'tersedia', qty_left: left, qty_initial: initial, received_at: at });
  const lots = [lot('F-01', 'F1', 100, 100, 1), lot('F-02', 'F1', 60, 100, 2), lot('F-03', 'F1', 300, 300, 3), lot('P-01', 'P1', 50, 50, 1), lot('K-01', 'K1', 80, 200, 1), lot('K-02', 'K2', 500, 500, 1)];
  const mats = jobs.map((j) => ({ ...j, fabric_sku: j.service === 'sub' ? 'K1' : null }));
  assert.deepEqual(plain(g.allocate_(mats, lots, skus, now, 120)), plain(allocate(mats, lots, skus, now, 120)));
  console.log('  ok   rekomendasi roll Code.gs sama dengan server');

  const H = 3600000, D = 864e5;
  const order = (id, extra) => ({ id, service: 'dtf', type: 'maklon', source: 'WhatsApp', status: 'selesai', stage: 'dtf', customer_name: 'C' + (id % 3), meter: 10 + id, total: 1000 * id, deadline: null, created_at: now - id * 9 * H, approved_at: now - id * 9 * H + H, finished_at: now - id * 8 * H, ...extra });
  const data = {
    orders: [order(1), order(2, { deadline: '2026-11-20' }), order(3, { service: 'sub', stage: 'cal', type: 'retail', source: 'Toko' }), order(4, { status: 'ditolak', finished_at: null, approved_at: null }), order(40), order(200, { created_at: now - 40 * D, approved_at: null, finished_at: now - 39 * D })],
    payments: [{ amount: 500, at: now - H }, { amount: 900, at: now - 8 * D }],
    logs: [{ type: 'Reject', reason: 'Tidak lolos QC, 2.5 m dicetak ulang', value: null, counted: 0, at: now - H }, { type: 'Loss Sales', reason: 'Kapasitas penuh: X, 9 m', value: 700, counted: 1, at: now - H }, { type: 'Loss Sales', reason: 'Double input', value: 700, counted: 0, at: now - H }],
    ledger: [{ sku_code: 'F', type: 'Produksi', qty: -40, at: now - H }, { sku_code: 'F', type: 'Waste', qty: -2, at: now - H }, { sku_code: 'TINTA', type: 'Habis', qty: -500, at: now - H }],
    meterSkus: ['F'], filmSkus: ['F'], firstOrderAt: now - 40 * D, ready: [{ id: 1, at: now - 2 * H }, { id: 2, at: now - H }, { id: 200, at: now - 38 * D }],
  };
  const norms = { dtf: 240, subp: null, cal: 90 };
  for (const period of ['day', 'week', 'month', 'year']) {
    for (const date of ['2026-11-27', '2026-11-30', '2027-01-01']) {
      assert.deepEqual(plain(g.report_(data, period, date, now, { cal: gcal, norms })), plain(report(data, period, date, now, { cal, norms })), period + ' ' + date);
    }
  }
  console.log('  ok   rekap Analysis Code.gs sama dengan server');
}
console.log('Kesiapan pindah: lolos');
