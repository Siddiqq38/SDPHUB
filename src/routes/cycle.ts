// Cycle Count bahan baku (pengganti stock opname). Roll / kemasan dihitung bergilir per SKU atau per bin:
// petugas menimbang (atau menghitung) tanpa melihat stok sistem, lalu FAT / SPV / Manager memposting selisihnya.
// Versi Apps Script-nya (cycle_) di apps-script/Code.gs harus sama.
import { Hono } from 'hono';
import { allow, audit, authn, bad, calendarOf, conflict, forbidden, loadSettings, notFound, now, oneOf, optStr, readJson, reqStr, type AppEnv } from '../core.ts';
import type { Db } from '../db.ts';
import type { Role } from '../domain.ts';
import { localDay } from '../lib/calendar.ts';
import { needsNote, qtyFromWeight, type Baseline } from '../lib/cycle.ts';
import { recount } from './inventory.ts';

export const CC_COUNTERS: Role[] = ['gudang', 'op', 'spv', 'fat', 'manager'];
export const CC_APPROVERS: Role[] = ['fat', 'spv', 'manager'];

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const grams = (v: unknown, label: string, allowNull = false): number | null => {
  if ((v === undefined || v === null || v === '') && allowNull) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1e7 || Math.abs(round3(v) - v) > 1e-9) throw bad(`${label} harus angka 0 atau lebih, maksimal 3 angka desimal`);
  return v;
};

async function sessionOf(db: Db, no: string) {
  const s = await db.prepare('SELECT * FROM cycle_counts WHERE cc_no = ? FOR UPDATE').bind(no).first<any>();
  if (!s) throw notFound('Sesi cycle count tidak ditemukan');
  if (s.status !== 'hitung') throw conflict('Sesi ini sudah ' + (s.status === 'batal' ? 'dibatalkan' : 'diposting'));
  return s;
}

/** Data layar Cycle Count. Stok sistem baris yang belum dihitung disembunyikan dari petugas hitung (blind count). */
export async function cycleState(db: Db, role: Role | 'master') {
  const approver = role === 'master' || CC_APPROVERS.includes(role as Role);
  const baselines = (await db.prepare('SELECT sku_code AS sku, method, tare_g AS tare, ref_qty AS "refQty", ref_g AS "refG", note, updated_by AS by, updated_at AS at FROM cc_baselines ORDER BY sku_code').all()).results;
  const counts = (await db.prepare(
    `SELECT * FROM cycle_counts WHERE status = 'hitung' OR id IN (SELECT id FROM cycle_counts WHERE status <> 'hitung' ORDER BY id DESC LIMIT 20) ORDER BY id DESC`,
  ).all<any>()).results;
  const nos = counts.map((s) => s.cc_no);
  const lines = nos.length
    ? (await db.prepare(`SELECT * FROM cycle_lines WHERE cc_no IN (${nos.map(() => '?').join(',')}) ORDER BY id`).bind(...nos).all<any>()).results
    : [];
  return {
    approver,
    counts: counts.map((s) => ({
      no: s.cc_no, scope: s.scope, status: s.status, note: s.note, by: s.created_by, at: s.created_at, closedBy: s.closed_by, closedAt: s.closed_at,
      lines: lines.filter((l) => l.cc_no === s.cc_no).map((l) => {
        const show = approver || l.counted_at != null || s.status !== 'hitung';
        return { lot: l.lot_code, sku: l.sku_code, bin: l.bin, system: show ? l.system_qty : null, gross: l.gross_g, counted: l.counted_qty, variance: show ? l.variance : null, note: l.note, by: l.counted_by, at: l.counted_at };
      }),
    })),
    baselines,
  };
}

export const cycleRoutes = new Hono<AppEnv>();
cycleRoutes.use('*', authn);

// Baseline berat per SKU (FAT, SPV, Manager).
cycleRoutes.post('/baseline', async (c) => {
  await allow(c, CC_APPROVERS, 'cycle');
  const b = await readJson(c);
  const sku = reqStr(b, 'sku', 60);
  const method = oneOf(b, 'method', ['timbang', 'hitung'] as const);
  const tare = grams(b.tare_g, 'Berat wadah', method === 'hitung');
  const refQty = grams(b.ref_qty, 'Isi acuan', method === 'hitung');
  const refG = grams(b.ref_g, 'Berat isi acuan', method === 'hitung');
  if (method === 'timbang' && (!refQty || !refG)) throw bad('Isi acuan dan beratnya harus lebih dari 0');
  const note = optStr(b, 'note', 300);
  const u = c.get('user');
  await c.env.DB.tx(async (db) => {
    if (!(await db.prepare('SELECT 1 FROM skus WHERE code = ?').bind(sku).first())) throw notFound('SKU tidak ditemukan');
    await db.prepare(
      `INSERT INTO cc_baselines (sku_code, method, tare_g, ref_qty, ref_g, note, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT (sku_code) DO UPDATE SET method = excluded.method, tare_g = excluded.tare_g, ref_qty = excluded.ref_qty, ref_g = excluded.ref_g, note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    ).bind(sku, method, tare, refQty, refG, note, u.code, now()).run();
    await audit(db, u.id, 'cc_baseline', 'sku', sku, { method, tare, refQty, refG });
  });
  return c.json({ ok: true });
});

// Mulai sesi: semua roll di rak untuk SKU dan / atau bin terpilih, kecuali yang sedang dihitung di sesi lain.
cycleRoutes.post('/start', async (c) => {
  await allow(c, CC_COUNTERS, 'cycle');
  const b = await readJson(c);
  const skus = b.skus === undefined || b.skus === null ? [] : b.skus;
  if (!Array.isArray(skus) || skus.length > 50 || skus.some((x) => typeof x !== 'string')) throw bad('Daftar SKU tidak valid');
  const bin = optStr(b, 'bin', 30)?.toUpperCase() ?? null;
  const note = optStr(b, 'note', 300);
  const u = c.get('user');
  const out = await c.env.DB.tx(async (db) => {
    const open = new Set((await db.prepare("SELECT l.lot_code FROM cycle_lines l JOIN cycle_counts s ON s.cc_no = l.cc_no WHERE s.status = 'hitung'").all<any>()).results.map((x) => x.lot_code));
    const lots = (await db.prepare("SELECT lot_code, sku_code, bin FROM lots WHERE status = 'tersedia' ORDER BY bin, sku_code, lot_code").all<any>()).results
      .filter((l) => (!skus.length || skus.includes(l.sku_code)) && (!bin || l.bin === bin) && !open.has(l.lot_code));
    if (!lots.length) throw conflict('Tidak ada roll / kemasan di rak untuk dihitung (atau semuanya sedang dihitung di sesi lain)');
    const day = localDay(now(), calendarOf(await loadSettings(db))).replace(/-/g, '').slice(2);
    const n = (await db.prepare("SELECT COUNT(*) AS n FROM cycle_counts WHERE cc_no LIKE ?").bind(`CC-${day}-%`).first<{ n: number }>())!.n;
    const no = `CC-${day}-${String(Number(n) + 1).padStart(2, '0')}`;
    const scope = [skus.length ? 'SKU ' + skus.join(', ') : 'Semua SKU', bin ? 'bin ' + bin : 'semua bin'].join(', ');
    await db.prepare("INSERT INTO cycle_counts (cc_no, scope, status, note, created_by, created_at) VALUES (?,?, 'hitung', ?,?,?)").bind(no, scope, note, u.code, now()).run();
    for (const l of lots) await db.prepare('INSERT INTO cycle_lines (cc_no, lot_code, sku_code, bin) VALUES (?,?,?,?)').bind(no, l.lot_code, l.sku_code, l.bin).run();
    await audit(db, u.id, 'cc_started', 'cycle', no, { scope, lots: lots.length });
    return { ok: true, no, lots: lots.length };
  });
  return c.json(out, 201);
});

// Catat hasil hitung satu roll: berat kotor (dikonversi lewat baseline) atau jumlah langsung. Boleh diulang selama sesi terbuka.
cycleRoutes.post('/count', async (c) => {
  await allow(c, CC_COUNTERS, 'cycle');
  const b = await readJson(c);
  const no = reqStr(b, 'cc_no', 30);
  const code = reqStr(b, 'lot', 40);
  const gross = grams(b.gross_g, 'Berat timbang', true);
  const direct = gross === null ? grams(b.qty, 'Jumlah hitung') : null;
  const note = optStr(b, 'note', 300);
  const u = c.get('user');
  const out = await c.env.DB.tx(async (db) => {
    await sessionOf(db, no);
    const line = await db.prepare('SELECT * FROM cycle_lines WHERE cc_no = ? AND lot_code = ? FOR UPDATE').bind(no, code).first<any>();
    if (!line) throw notFound('Roll ini tidak termasuk sesi tersebut');
    const lot = await db.prepare('SELECT qty_left FROM lots WHERE lot_code = ?').bind(code).first<any>();
    if (!lot) throw notFound('Roll / lot tidak ditemukan');
    let counted = direct as number;
    if (gross !== null) {
      const base = await db.prepare('SELECT * FROM cc_baselines WHERE sku_code = ?').bind(line.sku_code).first<Baseline>();
      if (!base || base.method !== 'timbang') throw bad('Baseline berat SKU ini belum diatur. Isi jumlah langsung atau atur baseline dahulu');
      const q = qtyFromWeight(base, gross);
      if (q === null) throw bad(`Berat ${gross} g di bawah berat wadah / selongsong (${base.tare_g} g). Periksa timbangan atau baseline`);
      counted = q;
    }
    const system = round3(Number(lot.qty_left));
    const variance = round3(counted - system);
    if (needsNote(system, counted) && !note) throw bad('Selisih lebih dari toleransi. Isi keterangan');
    await db.prepare('UPDATE cycle_lines SET system_qty = ?, gross_g = ?, counted_qty = ?, variance = ?, note = ?, counted_by = ?, counted_at = ? WHERE id = ?')
      .bind(system, gross, counted, variance, note, u.code, now(), line.id).run();
    return { ok: true, counted, ...(CC_APPROVERS.includes(u.role as Role) || u.role === 'master' ? { system, variance } : {}) };
  });
  return c.json(out);
});

// Posting: selisih tiap roll masuk kartu stok sebagai "Cycle Count". Pemakaian setelah roll dihitung tetap dihormati.
cycleRoutes.post('/post', async (c) => {
  await allow(c, CC_APPROVERS, 'cycle');
  const b = await readJson(c);
  const no = reqStr(b, 'cc_no', 30);
  const u = c.get('user');
  const out = await c.env.DB.tx(async (db) => {
    await sessionOf(db, no);
    const lines = (await db.prepare('SELECT * FROM cycle_lines WHERE cc_no = ? ORDER BY id').bind(no).all<any>()).results;
    const left = lines.filter((l) => l.counted_at == null).length;
    if (left) throw conflict(`${left} roll belum dihitung`);
    const touched = new Set<string>();
    let adjusted = 0;
    for (const l of lines) {
      if (!l.variance) continue;
      const lot = await db.prepare('SELECT * FROM lots WHERE lot_code = ? FOR UPDATE').bind(l.lot_code).first<any>();
      if (!lot) continue; // roll dihapus master setelah dihitung
      const next = Math.max(0, round3(lot.qty_left + l.variance));
      const delta = round3(next - lot.qty_left);
      if (!delta) continue;
      await db.prepare('INSERT INTO stock_ledger (sku_code, lot_code, type, qty, ref, note, by_user, at) VALUES (?,?,?,?,?,?,?,?)')
        .bind(lot.sku_code, lot.lot_code, 'Cycle Count', delta, no, l.note ?? `Hitung ${l.counted_qty}, sistem ${l.system_qty}`, u.code, now()).run();
      await db.prepare('UPDATE lots SET qty_left = ?, status = ? WHERE id = ?').bind(next, lot.bin ? (next > 0 ? 'tersedia' : 'habis') : lot.status, lot.id).run();
      touched.add(lot.sku_code);
      adjusted++;
    }
    for (const s of touched) await recount(db, s);
    await db.prepare("UPDATE cycle_counts SET status = 'diposting', closed_by = ?, closed_at = ? WHERE cc_no = ?").bind(u.code, now(), no).run();
    await audit(db, u.id, 'cc_posted', 'cycle', no, { lines: lines.length, adjusted });
    return { ok: true, adjusted };
  });
  return c.json(out);
});

cycleRoutes.post('/cancel', async (c) => {
  await allow(c, CC_COUNTERS, 'cycle');
  const b = await readJson(c);
  const no = reqStr(b, 'cc_no', 30);
  const u = c.get('user');
  await c.env.DB.tx(async (db) => {
    const s = await sessionOf(db, no);
    if (u.role !== 'master' && !CC_APPROVERS.includes(u.role as Role) && s.created_by !== u.code) throw forbidden('Hanya pembuat sesi atau FAT / SPV / Manager yang dapat membatalkan');
    await db.prepare("UPDATE cycle_counts SET status = 'batal', closed_by = ?, closed_at = ? WHERE cc_no = ?").bind(u.code, now(), no).run();
    await audit(db, u.id, 'cc_cancelled', 'cycle', no);
  });
  return c.json({ ok: true });
});
