// Alur PET film DTF di mesin: loading roll dari rak, kegiatan harian (cek nozzle, test print, reject),
// potong otomatis saat order selesai cetak, lepas roll, dan laporan per batch.
import { Hono } from 'hono';
import { allow, audit, authn, bad, calendarOf, conflict, forbidden, loadSettings, now, numericSettings, oneOf, optStr, pagesOf, readJson, reqStr, type AppEnv } from '../core.ts';
import type { Db } from '../db.ts';
import type { Role } from '../domain.ts';
import { filmMeter } from '../domain.ts';
import { localDay } from '../lib/calendar.ts';
import { candidates } from '../lib/materials.ts';
import { END_MARGIN, FILM_ACTIVITY, FILM_GROUPS, filmReport, orderFilmParts, type FilmActivity } from '../lib/film.ts';
import { consume, entry, lotOf, recount } from './inventory.ts';

const OPERATORS: Role[] = ['op', 'spv'];
// Admin/CS ikut mencatat kegiatan harian (cek nozzle, test print, test film baru, reject) dan margin akhir roll; loading dan kembali ke rak tetap Operator/SPV.
const RECORDERS: Role[] = ['op', 'spv', 'cs'];
const REPORT_ROLES: Role[] = ['manager', 'spv', 'op', 'gudang', 'cs', 'fat'];
const REPORT_PAGES = ['stok', 'produksi', 'laporan', 'analysis'];
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** cm aktual dari operator: lebih dari 0, maksimal 1 angka desimal. */
export function cmOf(v: unknown, label: string) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 100000 || Math.abs(Math.round(v * 10) - v * 10) > 1e-6) throw bad(`${label} diisi cm lebih dari 0, maksimal 1 angka desimal`);
  return v;
}

/** SKU PET film: bahan utama mesin DTF. */
async function filmSkus(db: Db) {
  const skus = (await db.prepare('SELECT code, machine, unit, kind FROM skus').all<any>()).results;
  return candidates(skus, 'dtf', null);
}

/** Roll yang sedang terpasang di mesin DTF. Pemasangan yang rollnya sudah habis ditutup otomatis. */
export async function loadedRoll(db: Db, lock = false) {
  const row = await db.prepare(`SELECT * FROM film_loads WHERE machine = 'dtf' AND unloaded_at IS NULL ORDER BY id DESC LIMIT 1${lock ? ' FOR UPDATE' : ''}`).first<any>();
  if (!row) return null;
  const lot = await db.prepare(`SELECT * FROM lots WHERE lot_code = ?${lock ? ' FOR UPDATE' : ''}`).bind(row.lot_code).first<any>();
  if (!lot || lot.status !== 'tersedia') {
    if (lock) await db.prepare("UPDATE film_loads SET unloaded_at = ?, unloaded_by = 'sistem', result = 'habis' WHERE id = ?").bind(now(), row.id).run();
    return null;
  }
  return { load: row, lot };
}

/** Nomor roll di dalam batch (1 dari 3) dan keadaannya: terpasang, utuh, sebagian, atau menunggu put away. */
export function rollsOf(lots: { lot_code: string; sku_code: string; batch: string; qty_initial: number; qty_left: number; bin: string | null; status: string }[], loaded: string | null) {
  return lots.map((l) => {
    const same = lots.filter((x) => x.batch === l.batch && x.sku_code === l.sku_code);
    const state = l.lot_code === loaded ? 'terpasang' : l.status === 'menunggu' ? 'menunggu' : l.qty_left >= l.qty_initial - 1e-9 ? 'utuh' : 'sebagian';
    return { lot: l.lot_code, sku: l.sku_code, batch: l.batch, no: l.lot_code.slice(l.batch.length + 1), left: l.qty_left, initial: l.qty_initial, bin: l.bin, state, inBatch: same.length };
  });
}

/** Ringkasan untuk layar: roll terpasang, bawaan cm, dan kegiatan hari ini. */
export async function filmState(db: Db, dayStart: number) {
  const r = await loadedRoll(db);
  const s = numericSettings(await loadSettings(db));
  const today = (await db.prepare(
    `SELECT type, COUNT(*) AS n, SUM(-qty) AS m FROM stock_ledger WHERE at >= ? AND type IN ('Cek nozzle','Test print QC','Test PET film baru') GROUP BY type`,
  ).bind(dayStart).all<any>()).results;
  // Stok roll PET film per nomor roll (utuh, sebagian, terpasang) dan pemakaian hari ini untuk peringatan top up.
  const codes = await filmSkus(db);
  const marks = codes.map(() => '?').join(',') || "''";
  const lots = codes.length ? (await db.prepare(`SELECT lot_code, sku_code, batch, qty_initial, qty_left, bin, status FROM lots WHERE status <> 'habis' AND sku_code IN (${marks}) ORDER BY received_at, lot_code`).bind(...codes).all<any>()).results : [];
  const min = codes.length ? Number((await db.prepare(`SELECT COALESCE(SUM(min_stock), 0) AS m FROM skus WHERE code IN (${marks})`).bind(...codes).first<any>())!.m) : 0;
  const reorder = codes.length ? Number((await db.prepare(`SELECT COALESCE(SUM(reorder_pcs), 0) AS m FROM skus WHERE code IN (${marks})`).bind(...codes).first<any>())!.m) : 0;
  const used = codes.length ? Number((await db.prepare(`SELECT COALESCE(SUM(-qty), 0) AS m FROM stock_ledger WHERE at >= ? AND qty < 0 AND lot_code IS NOT NULL AND type NOT IN ('Cycle Count', 'Opname', 'Adjustment') AND sku_code IN (${marks})`).bind(dayStart, ...codes).first<any>())!.m) : 0;
  return {
    rolls: rollsOf(lots, r?.lot.lot_code ?? null), min, reorder, usedToday: round3(used),
    loaded: r ? { lot: r.lot.lot_code, sku: r.lot.sku_code, batch: r.lot.batch, left: r.lot.qty_left, initial: r.lot.qty_initial, bin: r.lot.bin, at: r.load.loaded_at, by: r.load.loaded_by } : null,
    defaults: { nozzle: s.filmNozzleCm, qc: s.filmQcCm, newfilm: s.filmNewCm, end: s.filmEndCm },
    today: Object.fromEntries(today.map((t) => [t.type, { n: Number(t.n), m: round3(Number(t.m)) }])),
  };
}

/**
 * Order DTF selesai cetak tanpa daftar roll: potong otomatis dari roll terpasang.
 * Mengembalikan null bila tidak ada roll terpasang (jalur lama: isi per roll).
 */
export async function consumeLoaded(db: Db, o: any, by: string) {
  const r = await loadedRoll(db, true);
  if (!r) return null;
  const done = (await db.prepare(
    `SELECT COALESCE(SUM(CASE WHEN type = 'Produksi' THEN -qty ELSE 0 END), 0) AS y, COALESCE(SUM(CASE WHEN type = 'Margin cetak' THEN -qty ELSE 0 END), 0) AS m
     FROM stock_ledger WHERE ref = ?`,
  ).bind(o.order_no).first<any>())!;
  const s = numericSettings(await loadSettings(db));
  const parts = orderFilmParts(o, { yield: Number(done.y), margin: Number(done.m) }, (m) => filmMeter('dtf', m, 1, s));
  if (!parts.length) return { lot: r.lot.lot_code, parts };
  const total = round3(parts.reduce((a, p) => a + p.qty, 0));
  if (total > r.lot.qty_left + 1e-9) throw conflict(`Sisa roll terpasang ${r.lot.lot_code} ${r.lot.qty_left} m, order ini butuh ${total} m. Isi pemakaian per roll (ganti roll di tengah order).`);
  await consume(db, r.lot, parts, o.order_no, null, by, null);
  return { lot: r.lot.lot_code, parts };
}

export const filmRoutes = new Hono<AppEnv>();
filmRoutes.use('*', authn);

// Loading: ambil roll dari rak dan pasang di mesin DTF. Roll baru boleh langsung dicatat test PET film baru.
filmRoutes.post('/load', async (c) => {
  await allow(c, OPERATORS, 'produksi');
  const b = await readJson(c);
  const code = reqStr(b, 'lot', 40);
  const u = c.get('user');
  const out = await c.env.DB.tx(async (db) => {
    const cur = await loadedRoll(db, true);
    if (cur) throw conflict(`Roll ${cur.lot.lot_code} masih terpasang. Lepas dulu sebelum memasang roll lain.`);
    const lot = await lotOf(db, code);
    if (lot.status !== 'tersedia') throw conflict(lot.status === 'menunggu' ? 'Roll belum di-put away' : 'Roll ini sudah habis');
    if (!(await filmSkus(db)).includes(lot.sku_code)) throw bad('Roll ini bukan PET film DTF');
    await db.prepare("INSERT INTO film_loads (lot_code, machine, loaded_by, loaded_at) VALUES (?, 'dtf', ?, ?)").bind(code, u.code, now()).run();
    await entry(db, lot.sku_code, code, 'Loading', 0, 'Mesin DTF', lot.bin ? `Dari bin ${lot.bin}` : null, u.code);
    let left = lot.qty_left;
    if (b.new_test === true) {
      const s = numericSettings(await loadSettings(db));
      const cm = b.cm === undefined || b.cm === null ? s.filmNewCm! : cmOf(b.cm, 'Test PET film baru');
      if (cm > 0) left = await consume(db, lot, [{ label: FILM_ACTIVITY.newfilm.label, qty: round3(cm / 100) }], 'Mesin DTF', optStr(b, 'note', 300), u.code, null);
    }
    await audit(db, u.id, 'film_loaded', 'lot', code);
    return { ok: true, lot: code, left };
  });
  return c.json(out, 201);
});

// Kegiatan harian di mesin: memotong roll terpasang. cm bawaan dari Pengaturan, atau aktual bila diisi.
filmRoutes.post('/activity', async (c) => {
  await allow(c, RECORDERS, 'produksi');
  const b = await readJson(c);
  const requestKey = reqStr(b, 'request_key', 64);
  const kind = oneOf(b, 'kind', Object.keys(FILM_ACTIVITY) as FilmActivity[]);
  const def = FILM_ACTIVITY[kind];
  let note = optStr(b, 'note', 300);
  let label: string = def.label;
  let ref = 'Mesin DTF';
  if (kind === 'testprint') {
    const result = oneOf(b, 'result', ['yield', 'reject'] as const);
    label = result === 'yield' ? 'Produksi' : 'Reject';
    if (result === 'reject') note = note ?? 'Test print cetak reject';
    else note = note ?? 'Test print cetak dipakai (yield)';
  }
  if (kind === 'reject' && !note) throw bad('Isi alasan reject');
  const u = c.get('user');
  const out = await c.env.DB.tx(async (db) => {
    if (await db.prepare('SELECT 1 FROM stock_ledger WHERE request_key = ?').bind(requestKey).first()) return { ok: true, duplicate: true };
    const s = numericSettings(await loadSettings(db));
    const cm = def.setting && (b.cm === undefined || b.cm === null) ? s[def.setting]! : cmOf(b.cm, def.label);
    if (!(cm > 0)) throw bad(`${def.label} bernilai 0 cm di Pengaturan`);
    if (kind === 'nozzle' && b.again !== true) {
      const cal = calendarOf(await loadSettings(db));
      const start = Date.parse(localDay(now(), cal) + 'T00:00:00Z') - cal.offsetMin * 60000;
      const prev = await db.prepare("SELECT at, by_user FROM stock_ledger WHERE type = 'Cek nozzle' AND at >= ? ORDER BY id DESC LIMIT 1").bind(start).first<any>();
      if (prev) throw conflict(`Cek nozzle hari ini sudah dicatat oleh ${prev.by_user}. Konfirmasi bila memang cek nozzle lagi.`);
    }
    const orderNo = optStr(b, 'order_no', 40);
    if (orderNo) {
      const o = await db.prepare('SELECT service, status FROM orders WHERE order_no = ?').bind(orderNo).first<any>();
      if (!o || o.service !== 'dtf') throw bad('Nomor order DTF tidak ditemukan');
      ref = orderNo;
    }
    // Reject wajib menyebut penyebab dan customer: dari order bila dipilih, selain itu diisi (atau "Internal").
    let rejectLog: string | null = null;
    if (kind === 'reject') {
      const who = orderNo
        ? (await db.prepare('SELECT customer_name FROM orders WHERE order_no = ?').bind(orderNo).first<any>())!.customer_name
        : optStr(b, 'customer', 150);
      if (!who) throw bad('Isi customer yang terkena reject, atau pilih order (tulis Internal bila bukan untuk customer)');
      note = `${note} · Customer: ${who}`;
      rejectLog = `PET film reject ${cm} cm: ${note}`;
    }
    if (label === 'Produksi') {
      if (!orderNo) throw bad('Test print yang menjadi yield wajib dipilih ordernya');
      const o = await db.prepare('SELECT status FROM orders WHERE order_no = ?').bind(orderNo).first<any>();
      if (!['antrian', 'produksi', 'curing'].includes(o.status)) throw conflict('Order ini tidak sedang menunggu atau dalam cetak');
    }
    const r = await loadedRoll(db, true);
    if (!r) throw conflict('Belum ada roll PET film terpasang di mesin DTF. Lakukan loading dulu.');
    const left = await consume(db, r.lot, [{ label, qty: round3(cm / 100) }], ref, note, u.code, requestKey);
    if (rejectLog) await db.prepare("INSERT INTO logs (order_no, type, reason, value, counted, by_user, at) VALUES (?, 'Reject', ?, NULL, 0, ?, ?)").bind(orderNo ?? '-', rejectLog.slice(0, 500), u.code, now()).run();
    return { ok: true, lot: r.lot.lot_code, type: label, cm, left };
  });
  return c.json(out, 201);
});

// Lepas roll: kembali ke rak (bin wajib), atau roll habis (margin akhir + sisa dicatat sebagai selisih).
filmRoutes.post('/unload', async (c) => {
  const b = await readJson(c);
  const finish = b.finish === true;
  await allow(c, finish ? RECORDERS : OPERATORS, 'produksi');
  const u = c.get('user');
  const out = await c.env.DB.tx(async (db) => {
    const r = await loadedRoll(db, true);
    if (!r) throw conflict('Tidak ada roll terpasang');
    const { lot, load } = r;
    let left = lot.qty_left;
    if (finish) {
      const s = numericSettings(await loadSettings(db));
      const cm = b.cm === undefined || b.cm === null ? s.filmEndCm! : cmOf(b.cm, 'Margin akhir roll');
      const margin = round3(Math.min(cm / 100, lot.qty_left));
      if (margin > 0) left = await consume(db, lot, [{ label: END_MARGIN, qty: margin }], 'Mesin DTF', null, u.code, null);
      if (left > 0) {
        await entry(db, lot.sku_code, lot.lot_code, 'Habis', -left, 'Mesin DTF', optStr(b, 'note', 300) ?? 'Selisih sisa roll saat habis', u.code);
        await db.prepare("UPDATE lots SET qty_left = 0, status = 'habis' WHERE id = ?").bind(lot.id).run();
        await recount(db, lot.sku_code);
      }
    } else {
      const bin = reqStr(b, 'bin', 30).toUpperCase();
      if (!(await db.prepare('SELECT 1 FROM bins WHERE code = ?').bind(bin).first())) throw bad('Bin belum terdaftar di Master Bin');
      await db.prepare('UPDATE lots SET bin = ? WHERE id = ?').bind(bin, lot.id).run();
      await entry(db, lot.sku_code, lot.lot_code, 'Unloading', 0, bin, `Mesin DTF ke bin ${bin}`, u.code);
    }
    await db.prepare('UPDATE film_loads SET unloaded_at = ?, unloaded_by = ?, result = ? WHERE id = ?').bind(now(), u.code, finish ? 'habis' : 'rak', load.id).run();
    await audit(db, u.id, 'film_unloaded', 'lot', lot.lot_code, { finish });
    return { ok: true, lot: lot.lot_code, left: finish ? 0 : left };
  });
  return c.json(out);
});

async function reportAllowed(c: any) {
  const u = c.get('user');
  if (u.role !== 'master') {
    if (!REPORT_ROLES.includes(u.role)) throw forbidden();
    const pages = await pagesOf(c.env.DB, u.role);
    if (!REPORT_PAGES.some((p) => (pages as string[]).includes(p))) throw forbidden('Menu ini tidak diizinkan untuk peran Anda');
  }
}

// Rincian PET film terpakai satu hari (00.00 sampai 24.00 WITA): per jenis pemakaian dan per potongan, dengan order dan customer.
filmRoutes.post('/day', async (c) => {
  await reportAllowed(c);
  const b = await readJson(c);
  const db = c.env.DB;
  const cal = calendarOf(await loadSettings(db));
  const day = b.day == null ? localDay(now(), cal) : reqStr(b, 'day', 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day + 'T00:00:00Z'))) throw bad('Tanggal tidak valid');
  const start = Date.parse(day + 'T00:00:00Z') - cal.offsetMin * 60000;
  const codes = await filmSkus(db);
  c.header('Cache-Control', 'private, no-store');
  if (!codes.length) return c.json({ day, entries: [], groups: FILM_GROUPS });
  const rows = (await db.prepare(
    `SELECT l.at, l.lot_code, l.type, l.qty, l.ref, l.note, l.by_user, o.customer_name FROM stock_ledger l LEFT JOIN orders o ON o.order_no = l.ref
     WHERE l.at >= ? AND l.at < ? AND l.qty < 0 AND l.lot_code IS NOT NULL AND l.type NOT IN ('Cycle Count', 'Opname', 'Adjustment') AND l.sku_code IN (${codes.map(() => '?').join(',')}) ORDER BY l.id`,
  ).bind(start, start + 86400000, ...codes).all<any>()).results;
  return c.json({ day, groups: FILM_GROUPS, entries: rows.map((r) => ({ at: r.at, lot: r.lot_code, type: r.type, m: round3(-Number(r.qty)), ref: r.ref, customer: r.customer_name ?? null, note: r.note, by: r.by_user })) });
});

// Laporan PET film per batch dan per roll: yield, internal usage, reject, selisih, sisa.
filmRoutes.post('/report', async (c) => {
  await reportAllowed(c);
  const db = c.env.DB;
  const codes = await filmSkus(db);
  if (!codes.length) return c.json({ batches: [], rolls: [], groups: FILM_GROUPS });
  const marks = codes.map(() => '?').join(',');
  const lots = (await db.prepare(`SELECT lot_code, sku_code, batch, qty_initial, qty_left, bin, status, supplier, received_at FROM lots WHERE sku_code IN (${marks}) ORDER BY id`).bind(...codes).all<any>()).results;
  const ledger = (await db.prepare(`SELECT lot_code, type, qty, at FROM stock_ledger WHERE sku_code IN (${marks}) AND lot_code IS NOT NULL`).bind(...codes).all<any>()).results;
  const loaded = (await db.prepare("SELECT lot_code FROM film_loads WHERE unloaded_at IS NULL").all<any>()).results.map((x) => x.lot_code);
  c.header('Cache-Control', 'private, no-store');
  return c.json({ ...filmReport(lots, ledger.map((e) => ({ ...e, qty: Number(e.qty) })), loaded), groups: FILM_GROUPS });
});
