// Tinta (C/M/Y/K/W), powder DTF, tinta dan kertas sublim, serta kertas pelindung press diperlakukan seperti PET film: GR per botol / pack bernomor, put away ke bin,
// lalu dipasang di mesin. Layar menunjukkan botol mana yang sedang terpasang dan sisa stok per botol.
import { Hono } from 'hono';
import { allow, audit, authn, bad, conflict, now, oneOf, optStr, readJson, reqStr, type AppEnv } from '../core.ts';
import type { Db } from '../db.ts';
import type { Role } from '../domain.ts';
import { MACHINE_PLACE, isSupply, supplyRank } from '../lib/supply.ts';
import { entry, lotOf, recount } from './inventory.ts';

const OPERATORS: Role[] = ['op', 'spv'];

async function supplySkus(db: Db) {
  return (await db.prepare('SELECT code, name, machine, unit, kind, reorder_pcs FROM skus').all<any>()).results.filter(isSupply)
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
export async function supplyState(db: Db) {
  const skus = await supplySkus(db);
  if (!skus.length) return { slots: [] };
  const loaded = await loadedSupplies(db);
  const marks = skus.map(() => '?').join(',');
  const lots = (await db.prepare(`SELECT lot_code, sku_code, batch, qty_initial, qty_left, bin, status FROM lots WHERE status <> 'habis' AND sku_code IN (${marks}) ORDER BY received_at, lot_code`).bind(...skus.map((k) => k.code)).all<any>()).results;
  return {
    slots: skus.map((k) => {
      const L = loaded.get(k.code), mine = lots.filter((l) => l.sku_code === k.code);
      const rack = mine.filter((l) => l.status === 'tersedia' && l.lot_code !== L?.lot.lot_code);
      return {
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
