// Tinta (C/M/Y/K/W), powder DTF, tinta dan kertas sublim, serta kertas pelindung press diperlakukan seperti PET film: GR per botol / pack bernomor, put away ke bin,
// lalu dipasang di mesin. Layar menunjukkan botol mana yang sedang terpasang dan sisa stok per botol.
import { Hono } from 'hono';
import { allow, audit, authn, bad, conflict, now, oneOf, optStr, readJson, reqStr, type AppEnv } from '../core.ts';
import type { Db } from '../db.ts';
import type { Role } from '../domain.ts';
import { AUTO_USE_BY, MACHINE_PLACE, MEDIA, NO_INK, actualPerM, inkBaselines, isSupply, supplyRank } from '../lib/supply.ts';
import { candidates } from '../lib/materials.ts';
import { consume, entry, lotOf, recount } from './inventory.ts';

const OPERATORS: Role[] = ['op', 'spv'];

async function supplySkus(db: Db) {
  return (await db.prepare('SELECT code, name, machine, unit, kind, reorder_pcs, use_per_m FROM skus').all<any>()).results.filter(isSupply)
    .sort((a, b) => supplyRank(a.code, a.unit, a.machine) - supplyRank(b.code, b.unit, b.machine) || (a.code < b.code ? -1 : 1));
}

/** Botol / pack yang sedang terpasang per SKU. Pemasangan yang kemasannya sudah habis ditutup otomatis (bila lock). */
export async function loadedSupplies(db: Db, lock = false) {
  const rows = (await db.prepare(`SELECT * FROM supply_loads WHERE unloaded_at IS NULL ORDER BY id${lock ? ' FOR UPDATE' : ''}`).all<any>()).results;
  const out = new Map<string, { load: any; lot: any }>();
  for (const row of rows) {
    const lot = await db.prepare(`SELECT * FROM lots WHERE lot_code = ?${lock ? ' FOR UPDATE' : ''}`).bind(row.lot_code).first<any>();
    if (!lot || lot.status !== 'tersedia') {
      if (lock) await db.prepare("UPDATE supply_loads SET unloaded_at = ?, unloaded_by = 'sistem', result = 'habis' WHERE id = ?").bind(now(), row.id).run();
      continue;
    }
    out.set(row.sku_code, { load: row, lot });
  }
  return out;
}

/** Ringkasan per tinta / powder: botol terpasang, botol di rak, menunggu put away, dan titik pengajuan. */
export async function supplyState(db: Db, dayStart = 0) {
  const skus = await supplySkus(db);
  if (!skus.length) return { slots: [] };
  const loaded = await loadedSupplies(db);
  const mains = new Set([...(await mainCodes(db, 'subp'))]);
  const marks = skus.map(() => '?').join(',');
  const lots = (await db.prepare(`SELECT lot_code, sku_code, batch, qty_initial, qty_left, bin, status FROM lots WHERE status <> 'habis' AND sku_code IN (${marks}) ORDER BY received_at, lot_code`).bind(...skus.map((k) => k.code)).all<any>()).results;
  // Kalibrasi: botol / pack terakhir yang habis (dipasang dalam keadaan utuh), isi awal dibagi meter media (PET film / kertas sublim) selama terpasang.
  const lasts = new Map<string, { lot: string; initial: number; meters: number; perM: number | null; at: number }>();
  const done = (await db.prepare(`SELECT s.sku_code, s.lot_code, s.loaded_at, s.unloaded_at, l.qty_initial FROM supply_loads s JOIN lots l ON l.lot_code = s.lot_code
    WHERE s.result = 'habis' AND s.unloaded_by <> 'sistem' ORDER BY s.id DESC LIMIT 100`).all<any>()).results;
  for (const d of done) {
    const k = skus.find((x) => x.code === d.sku_code);
    if (!k || !['dtf', 'subp'].includes(k.machine) || lasts.has(d.sku_code) || (await mainCodes(db, k.machine)).includes(k.code)) continue;
    const loadedLeft = await db.prepare("SELECT COALESCE(SUM(qty), 0) AS q FROM stock_ledger WHERE lot_code = ? AND at < ? AND type NOT IN ('GR', 'Koreksi GR')").bind(d.lot_code, d.loaded_at).first<any>();
    if (Math.abs(Number(loadedLeft!.q)) > 1e-9) continue; // sudah terpakai sebelum dipasang: tidak dipakai untuk kalibrasi
    const meters = await mediaMeters(db, k.machine, d.loaded_at, d.unloaded_at);
    lasts.set(d.sku_code, { lot: d.lot_code, initial: Number(d.qty_initial), meters, perM: actualPerM(Number(d.qty_initial), meters), at: d.unloaded_at });
  }
  // Terpakai hari ini per SKU (pemakaian otomatis, habis; tanpa cycle count / opname).
  const used = new Map((await db.prepare(`SELECT sku_code, COALESCE(SUM(-qty), 0) AS q FROM stock_ledger WHERE at >= ? AND qty < 0 AND type NOT IN ('Cycle Count', 'Opname', 'Adjustment') AND sku_code IN (${marks}) GROUP BY sku_code`)
    .bind(dayStart, ...skus.map((k) => k.code)).all<any>()).results.map((r) => [r.sku_code, round3(Number(r.q))]));
  // Baseline otomatis dari loading berurutan: cm hasil cetak = order selesai cetak (area print, atau meter order) di layanan mesin itu.
  const loadRows = (await db.prepare(`SELECT s.sku_code, s.lot_code, s.loaded_at, s.result, l.batch, l.qty_initial FROM supply_loads s LEFT JOIN lots l ON l.lot_code = s.lot_code
    WHERE s.sku_code IN (${marks}) ORDER BY s.loaded_at, s.id`).bind(...skus.map((k) => k.code)).all<any>()).results;
  const printed = new Map<string, { at: number; cm: number }[]>();
  for (const svc of ['dtf', 'sub']) {
    printed.set(svc, (await db.prepare("SELECT finished_at AS at, COALESCE(NULLIF(film_m, 0), meter, 0) * 100 AS cm FROM orders WHERE service = ? AND finished_at IS NOT NULL AND status <> 'ditolak'").bind(svc).all<any>()).results
      .map((r) => ({ at: Number(r.at), cm: Number(r.cm) })));
  }
  const bases = new Map(skus.filter((k) => !mains.has(k.code)).map((k) => [k.code, inkBaselines(
    loadRows.filter((r) => r.sku_code === k.code).map((r) => ({ lot_code: r.lot_code, batch: r.batch ?? null, qty_initial: Number(r.qty_initial) || 0, loaded_at: Number(r.loaded_at), result: r.result })),
    printed.get(k.machine === 'dtf' ? 'dtf' : 'sub')!)]));
  return {
    slots: skus.map((k) => {
      const L = loaded.get(k.code), mine = lots.filter((l) => l.sku_code === k.code);
      const rack = mine.filter((l) => l.status === 'tersedia' && l.lot_code !== L?.lot.lot_code);
      return {
        main: mains.has(k.code), media: MEDIA[k.machine],
        perM: k.use_per_m ?? null, last: lasts.get(k.code) ?? null, today: used.get(k.code) ?? 0, base: bases.get(k.code) ?? null,
        sku: k.code, name: k.name, unit: k.unit, machine: k.machine, reorder: k.reorder_pcs ?? null, packs: mine.length,
        waiting: mine.filter((l) => l.status === 'menunggu').length,
        loaded: L ? { lot: L.lot.lot_code, batch: L.lot.batch, left: L.lot.qty_left, initial: L.lot.qty_initial, at: L.load.loaded_at, by: L.load.loaded_by } : null,
        rack: rack.map((l) => ({ lot: l.lot_code, batch: l.batch, bin: l.bin, left: l.qty_left, initial: l.qty_initial })),
      };
    }),
  };
}

/** Lepas botol terpasang: habis (sisa catatan dicatat Habis) atau kembali ke bin. */
async function release(db: Db, cur: { load: any; lot: any }, place: string, finish: boolean, bin: string | null, note: string | null, by: string) {
  const { lot, load } = cur;
  if (finish) {
    await entry(db, lot.sku_code, lot.lot_code, 'Habis', -lot.qty_left, place, note ?? 'Kemasan habis di mesin', by);
    await db.prepare("UPDATE lots SET qty_left = 0, status = 'habis' WHERE id = ?").bind(lot.id).run();
    await recount(db, lot.sku_code);
  } else {
    if (!bin) throw bad('Pilih bin tujuan');
    if (!(await db.prepare('SELECT 1 FROM bins WHERE code = ?').bind(bin).first())) throw bad('Bin belum terdaftar di Master Bin');
    await db.prepare('UPDATE lots SET bin = ? WHERE id = ?').bind(bin, lot.id).run();
    await entry(db, lot.sku_code, lot.lot_code, 'Unloading', 0, bin, `${place} ke bin ${bin}`, by);
  }
  await db.prepare('UPDATE supply_loads SET unloaded_at = ?, unloaded_by = ?, result = ? WHERE id = ?').bind(now(), by, finish ? 'habis' : 'rak', load.id).run();
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** Bahan utama mesin (PET film DTF, kertas sublim): dipotong per meter order, bukan per baseline. */
async function mainCodes(db: Db, machine: string) {
  const skus = (await db.prepare('SELECT code, machine, unit, kind FROM skus').all<any>()).results;
  return candidates(skus, machine as any, null);
}

/**
 * Media mesin terpotong sekian meter (PET film di DTF, kertas di printer sublim, meter press di press):
 * tinta / powder / kertas pelindung yang terpasang di mesin itu dan punya baseline (use_per_m) ikut dipotong.
 * Bila sisa catatan tidak cukup, dipotong sampai 0 (estimasi habis) tanpa menutup kemasan; operator yang menandai habis.
 */
/** Peringatan saat mulai cetak DTF: bahan yang belum dipasang tidak akan terpotong otomatis di Selesai cetak. Sama dengan startWarnings_ di Code.gs. */
export async function startWarnings(db: Db) {
  const warn: string[] = [];
  const film = await mainCodes(db, 'dtf');
  const row = await db.prepare("SELECT l.status FROM film_loads f JOIN lots l ON l.lot_code = f.lot_code WHERE f.machine = 'dtf' AND f.unloaded_at IS NULL ORDER BY f.id DESC LIMIT 1").first<{ status: string }>();
  if (row?.status !== 'tersedia' && film.length) {
    const any = await db.prepare(`SELECT 1 FROM lots WHERE status = 'tersedia' AND sku_code IN (${film.map(() => '?').join(',')}) LIMIT 1`).bind(...film).first();
    if (any) warn.push('Roll PET film belum dipasang di mesin (Panel PET film > Loading roll)');
  }
  const loaded = await loadedSupplies(db);
  const sup = (await supplySkus(db)).filter((k) => k.machine === 'dtf' && !film.includes(k.code) && !/^SDP-DTF-CLN-/.test(k.code));
  const noRate = sup.filter((k) => !(Number(k.use_per_m) > 0)).map((k) => k.name);
  const notLoaded = sup.filter((k) => Number(k.use_per_m) > 0 && !loaded.has(k.code)).map((k) => k.name);
  if (noRate.length) warn.push('Pakai per m belum diisi di Master SKU: ' + noRate.join(', '));
  if (notLoaded.length) warn.push('Belum dipasang di mesin: ' + notLoaded.join(', '));
  return warn;
}

export async function followMachine(db: Db, machine: string, meters: number, ref: string, by: string) {
  const main = await mainCodes(db, machine);
  const skus = (await supplySkus(db)).filter((k) => k.machine === machine && Number(k.use_per_m) > 0 && !main.includes(k.code));
  if (!skus.length) return;
  const loaded = await loadedSupplies(db, true);
  for (const k of skus) {
    const L = loaded.get(k.code);
    if (!L) continue;
    const rate = Number(k.use_per_m), want = round3(meters * rate), take = round3(Math.min(want, L.lot.qty_left));
    if (take <= 0) continue;
    await entry(db, k.code, L.lot.lot_code, AUTO_USE_BY[machine], -take, ref, `${meters} m ${MEDIA[machine]} x ${rate} ${k.unit}/m` + (take < want ? `, estimasi habis (kurang ${round3(want - take)} ${k.unit})` : ''), by);
    await db.prepare('UPDATE lots SET qty_left = ? WHERE id = ?').bind(round3(L.lot.qty_left - take), L.lot.id).run();
    await recount(db, k.code);
  }
}
export const followFilm = (db: Db, meters: number, ref: string, by: string) => followMachine(db, 'dtf', meters, ref, by);

/** Selesai print sublim tanpa isian roll: potong kertas sublim dari roll terpasang sepanjang meter order (cetak ulang: meter reject). */
export async function consumeLoadedPaper(db: Db, o: any, by: string) {
  const main = await mainCodes(db, 'subp');
  const L = [...(await loadedSupplies(db, true)).values()].find((x) => main.includes(x.lot.sku_code));
  if (!L) return null;
  const meter = round3(o.rework_m ?? o.meter);
  if (meter > L.lot.qty_left + 1e-9) throw conflict(`Sisa kertas terpasang ${L.lot.lot_code} ${L.lot.qty_left} m, order ini butuh ${meter} m. Isi pemakaian per roll (ganti roll di tengah order).`);
  const parts = [{ label: 'Produksi', qty: meter }];
  await consume(db, L.lot, parts, o.order_no, null, by, null);
  return { lot: L.lot.lot_code, parts };
}

/** Meter media tercetak (tanpa margin akhir roll, habis, opname, cycle count) dalam rentang waktu: PET film (DTF) atau kertas sublim. */
async function mediaMeters(db: Db, machine: string, from: number, to: number) {
  const codes = await mainCodes(db, machine);
  if (!codes.length) return 0;
  const r = await db.prepare(`SELECT COALESCE(SUM(-qty), 0) AS m FROM stock_ledger WHERE qty < 0 AND at >= ? AND at <= ? AND type NOT IN (?, 'Habis', 'Opname', 'Cycle Count', 'Adjustment') AND sku_code IN (${codes.map(() => '?').join(',')})`)
    .bind(from, to, NO_INK, ...codes).first<any>();
  return round3(Number(r!.m));
}

export const supplyRoutes = new Hono<AppEnv>();
supplyRoutes.use('*', authn);

// Pasang botol / pack dari rak. Bila warna itu masih ada botol terpasang, kirim prev: 'habis' (ganti botol kosong) atau 'rak'.
supplyRoutes.post('/load', async (c) => {
  await allow(c, OPERATORS, 'produksi');
  const b = await readJson(c);
  const code = reqStr(b, 'lot', 40);
  const prev = b.prev == null ? null : oneOf(b, 'prev', ['habis', 'rak'] as const);
  const bin = b.bin == null ? null : reqStr(b, 'bin', 30).toUpperCase();
  const u = c.get('user');
  const out = await c.env.DB.tx(async (db) => {
    const lot = await lotOf(db, code);
    const sku = (await supplySkus(db)).find((k) => k.code === lot.sku_code);
    if (!sku) throw bad('Kemasan ini bukan tinta, powder, atau kertas yang dipasang di mesin');
    if (lot.status !== 'tersedia') throw conflict(lot.status === 'menunggu' ? 'Botol / pack belum di-put away' : 'Botol / pack ini sudah habis');
    const cur = (await loadedSupplies(db, true)).get(lot.sku_code);
    let replaced: string | null = null;
    if (cur) {
      if (cur.lot.lot_code === code) throw conflict(`${code} sudah terpasang`);
      if (!prev) throw conflict(`${cur.lot.lot_code} masih terpasang untuk ${sku.name}. Tandai habis atau kembalikan ke rak dulu.`);
      await release(db, cur, MACHINE_PLACE[sku.machine], prev === 'habis', bin, null, u.code);
      replaced = cur.lot.lot_code;
    }
    await db.prepare('INSERT INTO supply_loads (lot_code, sku_code, loaded_by, loaded_at) VALUES (?,?,?,?)').bind(code, lot.sku_code, u.code, now()).run();
    await entry(db, lot.sku_code, code, 'Loading', 0, MACHINE_PLACE[sku.machine], lot.bin ? `Dari bin ${lot.bin}` : null, u.code);
    await audit(db, u.id, 'supply_loaded', 'lot', code, replaced ? { replaced, prev } : undefined);
    return { ok: true, lot: code, sku: lot.sku_code, replaced };
  });
  return c.json(out, 201);
});

// Lepas botol / pack terpasang: habis, atau kembali ke rak (bin wajib).
supplyRoutes.post('/unload', async (c) => {
  await allow(c, OPERATORS, 'produksi');
  const b = await readJson(c);
  const sku = reqStr(b, 'sku', 60);
  const finish = b.finish === true;
  const bin = finish ? null : reqStr(b, 'bin', 30).toUpperCase();
  const u = c.get('user');
  const out = await c.env.DB.tx(async (db) => {
    const cur = (await loadedSupplies(db, true)).get(sku);
    if (!cur) throw conflict('Tidak ada botol / pack terpasang untuk SKU ini');
    const machine = (await db.prepare('SELECT machine FROM skus WHERE code = ?').bind(sku).first<any>())?.machine;
    await release(db, cur, MACHINE_PLACE[machine] ?? 'Mesin', finish, bin, optStr(b, 'note', 300), u.code);
    await audit(db, u.id, 'supply_unloaded', 'lot', cur.lot.lot_code, { finish });
    return { ok: true, lot: cur.lot.lot_code };
  });
  return c.json(out);
});
