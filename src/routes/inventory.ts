// Inventory per roll / kemasan: master SKU dan bin, GR, put away, pemakaian, dan opname.
// Stok SKU = jumlah sisa semua lot yang sudah di-put away.
import { Hono } from 'hono';
import { allow, audit, authn, bad, conflict, notFound, now, oneOf, optStr, readJson, reqNum, reqStr, type AppEnv } from '../core.ts';
import type { Db } from '../db.ts';
import type { Role } from '../domain.ts';
import { allocate, candidates, type Lot, type Sku, type Stage } from '../lib/materials.ts';
import { NO_INK } from '../lib/supply.ts';
import { followMachine } from './supply.ts';
import { activeJobs, planConfig } from './capacity.ts';
import { calendarOf, forbidden, loadSettings, pagesOf } from '../core.ts';
import { localDay } from '../lib/calendar.ts';

export const RECEIVERS: Role[] = ['gudang', 'op', 'cs', 'spv', 'manager']; // GR dan put away: seluruh tim SDP
export const USERS_OF_STOCK: Role[] = ['gudang', 'op', 'spv'];
const KEEPERS: Role[] = ['gudang', 'spv'];
export const USAGE = { produksi: 'Produksi', test: 'Test print', reject: 'Reject', refund: 'Refund', waste: 'Waste' } as const;

const GR_FIXERS: Role[] = ['gudang', 'spv', 'manager']; // boleh koreksi GR siapa pun; peran lain hanya GR miliknya
const round3 = (n: number) => Math.round(n * 1000) / 1000;
/** Isi standar per kemasan (Master SKU). undefined = tidak diubah, null = dikosongkan. */
const packOf = (b: Record<string, any>) => (b.pack === undefined ? undefined : b.pack === null || b.pack === '' || b.pack === 0 ? null : amount(b.pack, 'Isi per kemasan'));
/** No GR otomatis: GRRM + tanggal lokal (YYMMDD) + urutan hari itu, mis. GRRM261210-01. */
export const grPrefix = (day: string) => `GRRM${day.slice(2, 4)}${day.slice(5, 7)}${day.slice(8, 10)}-`;
export function nextGrNo(batches: string[], day: string) {
  const pre = grPrefix(day);
  const n = batches.reduce((a, b) => (b.startsWith(pre) ? Math.max(a, Number(b.slice(pre.length)) || 0) : a), 0) + 1;
  return pre + String(n).padStart(2, '0');
}
const CODE = /^[A-Z0-9][A-Z0-9._-]{1,29}$/;
const codeOf = (b: Record<string, any>, k: string, label: string) => {
  const v = reqStr(b, k, 30).toUpperCase();
  if (!CODE.test(v)) throw bad(`${label} 2 sampai 30 huruf, angka, titik, garis, tanpa spasi`);
  return v;
};
const amount = (v: unknown, label: string) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1e6 || Math.abs(round3(v) - v) > 1e-9) throw bad(`${label} harus angka 0 atau lebih, maksimal 3 angka desimal`);
  return v;
};

/** Pakai per meter PET film (tinta / powder). undefined = tidak diubah, null = tidak dipotong otomatis. */
const perMOf = (b: Record<string, any>) => {
  if (b.per_m === undefined) return undefined;
  if (b.per_m === null || b.per_m === '') return null;
  if (typeof b.per_m !== 'number' || !Number.isFinite(b.per_m) || b.per_m <= 0 || b.per_m > 10000 || Math.abs(round3(b.per_m) - b.per_m) > 1e-9) throw bad('Pakai per meter diisi angka lebih dari 0, maksimal 3 angka desimal');
  return b.per_m;
};
/** Titik pengajuan (jumlah botol / pack). undefined = tidak diubah, null = tanpa titik pengajuan. */
const reorderOf = (b: Record<string, any>) => {
  if (b.reorder === undefined) return undefined;
  if (b.reorder === null || b.reorder === '') return null;
  if (typeof b.reorder !== 'number' || !Number.isInteger(b.reorder) || b.reorder < 0 || b.reorder > 100000) throw bad('Titik pengajuan diisi bilangan bulat: botol / pack, atau meter untuk SKU roll (0 sampai 100000)');
  return b.reorder;
};

export async function recount(db: Db, sku: string) {
  await db.prepare("UPDATE skus SET stock = ROUND((SELECT COALESCE(SUM(qty_left), 0) FROM lots WHERE sku_code = ? AND status = 'tersedia')::numeric, 3) WHERE code = ?").bind(sku, sku).run();
}
export async function lotOf(db: Db, code: string) {
  const lot = await db.prepare('SELECT * FROM lots WHERE lot_code = ? FOR UPDATE').bind(code).first<any>();
  if (!lot) throw notFound('Roll / lot tidak ditemukan');
  return lot;
}
export const entry = (db: Db, sku: string, lot: string, type: string, qty: number, ref: string, note: string | null, by: string, key: string | null = null) =>
  db.prepare('INSERT INTO stock_ledger (sku_code, lot_code, type, qty, ref, note, by_user, at, request_key) VALUES (?,?,?,?,?,?,?,?,?)').bind(sku, lot, type, qty, ref, note, by, now(), key).run();

export async function materialData(db: Db) {
  const skus = (await db.prepare("SELECT code, name, machine, unit FROM skus WHERE kind = 'rm' ORDER BY code").all<Sku & { name: string }>()).results;
  const lots = (await db.prepare("SELECT lot_code, sku_code, bin, status, qty_left, qty_initial, received_at FROM lots WHERE status = 'tersedia' ORDER BY id").all<Lot>()).results;
  return { skus, lots };
}
/** Rekomendasi dan booking untuk semua order aktif. */
export async function materialPlan(db: Db) {
  const { skus, lots } = await materialData(db);
  const cfg = planConfig(await loadSettings(db));
  return { skus, lots, ...allocate(await activeJobs(db), lots, skus, now(), cfg.holdMin) };
}

/** Potong satu roll; tiap jenis pemakaian menjadi satu baris kartu stok. */
export async function consume(db: Db, lot: any, parts: { label: string; qty: number }[], ref: string, note: string | null, by: string, key: string | null) {
  const total = round3(parts.reduce((a, p) => a + p.qty, 0));
  if (total > lot.qty_left + 1e-9) throw conflict(`Pemakaian ${total} melebihi sisa ${lot.lot_code} (${lot.qty_left})`);
  const left = round3(lot.qty_left - total);
  for (const p of parts) await entry(db, lot.sku_code, lot.lot_code, p.label, -p.qty, ref, note, by, key);
  await db.prepare('UPDATE lots SET qty_left = ?, status = ? WHERE id = ?').bind(left, left > 0 ? 'tersedia' : 'habis', lot.id).run();
  await recount(db, lot.sku_code);
  // PET film / kertas sublim terpotong: tinta dan powder yang terpasang di mesin itu ikut berkurang sesuai baseline per meter.
  const meters = round3(parts.filter((p) => p.label !== NO_INK).reduce((a, p) => a + p.qty, 0));
  if (meters > 0) {
    const k = await db.prepare('SELECT code, machine, unit, kind FROM skus WHERE code = ?').bind(lot.sku_code).first<any>();
    for (const m of ['dtf', 'subp'] as const) if (k && candidates([k], m, null).length) await followMachine(db, m, meters, ref, by);
  }
  return left;
}
function partsOf(b: Record<string, any>) {
  const parts = Object.entries(USAGE).map(([k, label]) => ({ label, qty: amount(b[k] ?? 0, label) })).filter((p) => p.qty > 0);
  if (!parts.length) throw bad('Isi minimal satu jumlah pemakaian');
  const note = optStr(b, 'note', 300);
  if (!note && parts.some((p) => ['Reject', 'Refund', 'Waste'].includes(p.label))) throw bad('Isi keterangan untuk reject, refund, atau waste');
  return { parts, note };
}

/**
 * Pemakaian bahan saat satu tahap produksi selesai. Wajib diisi bila bahannya ada di rak;
 * roll di luar rekomendasi boleh dipakai dengan keterangan.
 */
export async function consumeForOrder(db: Db, o: any, input: unknown, by: string) {
  const plan = await materialPlan(db);
  const stage = o.stage as Stage;
  const codes = candidates(plan.skus, stage, o.fabric_sku);
  const list = input === undefined || input === null ? [] : input;
  if (!Array.isArray(list) || list.length > 5) throw bad('Daftar bahan tidak valid');
  if (!list.length) {
    if (plan.lots.some((l) => codes.includes(l.sku_code))) throw bad('Catat roll yang dipakai untuk order ini');
    return 0;
  }
  const recommended = plan.needs.find((n) => n.id === o.id && n.stage === stage)?.picks.map((p) => p.lot) ?? [];
  const seen = new Set<string>();
  for (const m of list as Record<string, any>[]) {
    const code = reqStr(m, 'lot', 40);
    if (seen.has(code)) throw bad('Satu roll cukup diisi satu baris');
    seen.add(code);
    const { parts, note } = partsOf(m);
    const lot = await lotOf(db, code);
    if (lot.status !== 'tersedia') throw conflict(`Roll ${code} tidak tersedia`);
    if (!codes.includes(lot.sku_code)) throw bad(`Roll ${code} bukan bahan untuk tahap ini`);
    if (!note && recommended.length && !recommended.includes(code)) throw bad(`${code} di luar rekomendasi. Isi alasan penggantian`);
    await consume(db, lot, parts, o.order_no, note, by, null);
  }
  return list.length;
}

/**
 * Hasil cetak yang ternyata reject atau di-refund: pindahkan dari Produksi (print bagus) ke kategori itu.
 * Stok roll tidak berubah karena filmnya sudah terpotong. Mengembalikan meter yang dipindahkan.
 */
export async function reclassify(db: Db, orderNo: string, type: 'Reject' | 'Refund', meter: number, reason: string, by: string) {
  const used = (await db.prepare("SELECT lot_code, sku_code, SUM(-qty) AS q, MAX(id) AS last FROM stock_ledger WHERE ref = ? AND type = 'Produksi' GROUP BY lot_code, sku_code ORDER BY MAX(id) DESC").bind(orderNo).all<any>()).results;
  let rest = meter;
  for (const u of used) {
    const take = round3(Math.min(rest, Number(u.q)));
    if (take <= 0) continue;
    await entry(db, u.sku_code, u.lot_code, 'Produksi', take, orderNo, 'Dipindahkan ke ' + type, by);
    await entry(db, u.sku_code, u.lot_code, type, -take, orderNo, reason, by);
    rest = round3(rest - take);
    if (rest <= 0) break;
  }
  return round3(meter - rest);
}

export const inventoryRoutes = new Hono<AppEnv>();
inventoryRoutes.use('*', authn);

// ---- Master ----
inventoryRoutes.post('/sku', async (c) => {
  await allow(c, KEEPERS, 'stok');
  const b = await readJson(c);
  const code = codeOf(b, 'code', 'Kode SKU');
  const machine = oneOf(b, 'machine', ['dtf', 'subp', 'cal'] as const);
  const unit = oneOf(b, 'unit', ['meter', 'cm', 'ml', 'gram', 'pcs'] as const);
  const kind = b.kind == null ? 'rm' : oneOf(b, 'kind', ['rm', 'fg', 'svc'] as const);
  const min = reqNum(b, 'min', 0, true);
  const reorder = reorderOf(b);
  const name = reqStr(b, 'name', 150);
  const pack = packOf(b) ?? null;
  if (await c.env.DB.prepare('SELECT 1 FROM skus WHERE code = ?').bind(code).first()) throw conflict('Kode SKU sudah dipakai');
  await c.env.DB.prepare('INSERT INTO skus (code, name, svc, unit, stock, min_stock, machine, kind, reorder_pcs, pack_qty) VALUES (?,?,?,?,0,?,?,?,?,?)')
    .bind(code, name, machine === 'dtf' ? 'dtf' : 'sub', unit, min, machine, kind, reorder ?? null, pack).run();
  await audit(c.env.DB, c.get('user').id, 'sku_created', 'sku', code);
  return c.json({ ok: true }, 201);
});
inventoryRoutes.put('/sku/:code', async (c) => {
  await allow(c, KEEPERS, 'stok');
  const b = await readJson(c);
  const min = reqNum(b, 'min', 0, true);
  const kind = b.kind == null ? null : oneOf(b, 'kind', ['rm', 'fg', 'svc'] as const);
  const pack = packOf(b);
  const code = c.req.param('code');
  if (kind === 'svc' && (await c.env.DB.prepare("SELECT 1 FROM lots WHERE sku_code = ? AND status <> 'habis'").bind(code).first())) throw conflict('SKU masih punya stok, tidak bisa dijadikan jasa');
  const reorder = reorderOf(b);
  const perM = perMOf(b);
  const r = await c.env.DB.prepare('UPDATE skus SET min_stock = ?, kind = COALESCE(?, kind), pack_qty = CASE WHEN ? THEN ? ELSE pack_qty END WHERE code = ?').bind(min, kind, pack !== undefined, pack ?? null, code).run();
  if (!r.meta.changes) throw notFound('SKU tidak ditemukan');
  if (reorder !== undefined) await c.env.DB.prepare('UPDATE skus SET reorder_pcs = ? WHERE code = ?').bind(reorder, code).run();
  if (perM !== undefined) await c.env.DB.prepare('UPDATE skus SET use_per_m = ? WHERE code = ?').bind(perM, code).run();
  await audit(c.env.DB, c.get('user').id, 'sku_updated', 'sku', code, { min, kind, pack, reorder, perM });
  return c.json({ ok: true });
});
inventoryRoutes.post('/bin', async (c) => {
  await allow(c, KEEPERS, 'stok');
  const b = await readJson(c);
  const code = codeOf(b, 'code', 'Kode bin');
  await c.env.DB.tx(async (db) => {
    if (b.remove === true) {
      if (await db.prepare("SELECT 1 FROM lots WHERE bin = ? AND status <> 'habis'").bind(code).first()) throw conflict('Bin masih berisi barang');
      if (!(await db.prepare('DELETE FROM bins WHERE code = ?').bind(code).run()).meta.changes) throw notFound('Bin tidak ditemukan');
    } else {
      if (await db.prepare('SELECT 1 FROM bins WHERE code = ?').bind(code).first()) throw conflict('Kode bin sudah ada');
      await db.prepare('INSERT INTO bins (code, note, created_at) VALUES (?,?,?)').bind(code, optStr(b, 'note', 100), now()).run();
    }
    await audit(db, c.get('user').id, b.remove === true ? 'bin_removed' : 'bin_created', 'bin', code);
  });
  return c.json({ ok: true }, 201);
});

// ---- GR: setiap roll / kemasan mendapat ID sendiri ----
inventoryRoutes.post('/gr', async (c) => {
  await allow(c, RECEIVERS, 'stok');
  const b = await readJson(c);
  const requestKey = reqStr(b, 'request_key', 64);
  const sku = reqStr(b, 'sku', 60);
  const auto = b.batch == null || b.batch === '';
  let batch = auto ? '' : codeOf(b, 'batch', 'No GR');
  const rolls = reqNum(b, 'rolls', 0);
  if (!Number.isInteger(rolls) || rolls > 100) throw bad('Jumlah roll / kemasan 1 sampai 100');
  const qty = amount(b.qty, 'Isi per roll');
  if (!qty) throw bad('Isi per roll harus lebih dari 0');
  const supplier = reqStr(b, 'supplier', 150);
  const docNo = optStr(b, 'doc_no', 150); // Keterangan: No SJ, penerima, dll.
  const u = c.get('user');
  const result = await c.env.DB.tx(async (db) => {
    const dup = await db.prepare('SELECT lot_code FROM lots WHERE request_key = ? ORDER BY id').bind(requestKey).all<any>();
    if (dup.results.length) return { ok: true, duplicate: true, lots: dup.results.map((x) => x.lot_code) };
    if (!(await db.prepare('SELECT 1 FROM skus WHERE code = ? FOR UPDATE').bind(sku).first())) throw notFound('SKU tidak ditemukan');
    if (auto) {
      await db.prepare('SELECT pg_advisory_xact_lock(7311)').run(); // satu No GR otomatis pada satu waktu
      const day = localDay(now(), calendarOf(await loadSettings(db)));
      const seen = await db.prepare('SELECT DISTINCT batch FROM lots WHERE batch LIKE ?').bind(grPrefix(day) + '%').all<any>();
      batch = nextGrNo(seen.results.map((x) => String(x.batch)), day);
    }
    const used = await db.prepare('SELECT lot_code FROM lots WHERE batch = ?').bind(batch).all<any>();
    let n = used.results.reduce((a, x) => Math.max(a, Number(x.lot_code.slice(batch.length + 1)) || 0), 0);
    const codes: string[] = [];
    for (let i = 0; i < rolls; i++) {
      const code = `${batch}-${String(++n).padStart(2, '0')}`;
      await db.prepare("INSERT INTO lots (lot_code, sku_code, batch, qty_initial, qty_left, status, supplier, doc_no, received_by, received_at, request_key) VALUES (?,?,?,?,?, 'menunggu', ?,?,?,?,?)")
        .bind(code, sku, batch, qty, qty, supplier, docNo, u.code, now(), requestKey).run();
      await entry(db, sku, code, 'GR', qty, batch, supplier + (docNo ? ' · ' + docNo : ''), u.code);
      codes.push(code);
    }
    await audit(db, u.id, 'goods_received', 'sku', sku, { batch, rolls, qty });
    return { ok: true, batch, lots: codes };
  });
  return c.json(result, 201);
});

// Koreksi isi GR yang salah input (mis. 2000 ml seharusnya 1000 ml). Isi awal dan sisa bergeser sebesar selisihnya,
// tercatat di kartu stok sebagai "Koreksi GR". Gudang, SPV, Manager untuk semua roll; peran lain hanya GR miliknya.
inventoryRoutes.post('/fix', async (c) => {
  await allow(c, RECEIVERS, 'stok');
  const b = await readJson(c);
  const right = amount(b.qty, 'Isi yang benar');
  if (!right) throw bad('Isi yang benar harus lebih dari 0');
  const note = reqStr(b, 'note', 300);
  const list = b.lots;
  if (!Array.isArray(list) || !list.length || list.length > 100 || list.some((x) => typeof x !== 'string') || new Set(list).size !== list.length) throw bad('Pilih 1 sampai 100 roll / kemasan');
  const u = c.get('user');
  const keeper = u.role === 'master' || GR_FIXERS.includes(u.role);
  const fixed = await c.env.DB.tx(async (db) => {
    const plan = [];
    for (const code of list as string[]) {
      const l = await lotOf(db, code);
      if (l.status === 'habis') throw conflict(`${code} sudah habis, tidak bisa dikoreksi`);
      if (!keeper && l.received_by !== u.code) throw forbidden(`${code} diterima oleh ${l.received_by}. Koreksi oleh Gudang, SPV, atau Manager`);
      const from = Number(l.qty_initial), d = round3(right - from), left = round3(Number(l.qty_left) + d);
      if (!d) throw conflict(`${code} isinya sudah ${right}`);
      if (left < 0) throw conflict(`${code} sudah terpakai ${round3(from - Number(l.qty_left))}, lebih dari isi yang benar`);
      plan.push({ l, d, left, from });
    }
    const skus = new Set<string>();
    for (const x of plan) {
      await entry(db, x.l.sku_code, x.l.lot_code, 'Koreksi GR', x.d, x.l.batch, `Isi ${x.from} ke ${right}: ${note}`, u.code);
      await db.prepare('UPDATE lots SET qty_initial = ?, qty_left = ?, status = ? WHERE id = ?').bind(right, x.left, x.left > 0 ? x.l.status : 'habis', x.l.id).run();
      await audit(db, u.id, 'gr_corrected', 'lot', x.l.lot_code, { from: x.from, to: right, delta: x.d });
      skus.add(x.l.sku_code);
    }
    for (const k of skus) await recount(db, k);
    return plan.length;
  });
  return c.json({ ok: true, fixed });
});

// Put away (atau pindah bin). Stok baru dihitung tersedia setelah punya bin.
// Satu roll ("lot") atau banyak roll sekaligus ("lots", put away massal) dalam satu permintaan.
inventoryRoutes.post('/putaway', async (c) => {
  await allow(c, RECEIVERS, 'stok');
  const b = await readJson(c);
  const many = Array.isArray(b.lots);
  if (many && ((b.lots as unknown[]).length === 0 || (b.lots as unknown[]).length > 200)) throw bad('Pilih 1 sampai 200 roll');
  const codes = many ? (b.lots as unknown[]).map((x) => reqStr({ lot: x }, 'lot', 40)) : [reqStr(b, 'lot', 40)];
  if (new Set(codes).size !== codes.length) throw bad('Ada roll yang dipilih dua kali');
  const bin = reqStr(b, 'bin', 30).toUpperCase();
  const u = c.get('user');
  await c.env.DB.tx(async (db) => {
    if (!(await db.prepare('SELECT 1 FROM bins WHERE code = ?').bind(bin).first())) throw bad('Bin belum terdaftar di Master Bin');
    // Periksa semua roll dulu agar tidak ada yang tersimpan setengah.
    const lots = [];
    for (const code of codes) {
      const lot = await lotOf(db, code);
      if (lot.status === 'habis') throw conflict((many ? code + ': ' : '') + 'Roll ini sudah habis');
      if (lot.bin === bin) throw conflict((many ? code + ': ' : '') + 'Roll sudah berada di bin tersebut');
      lots.push(lot);
    }
    for (const lot of lots) {
      await db.prepare("UPDATE lots SET bin = ?, status = 'tersedia', putaway_by = ?, putaway_at = ? WHERE id = ?").bind(bin, u.code, now(), lot.id).run();
      await entry(db, lot.sku_code, lot.lot_code, lot.bin ? 'Pindah bin' : 'Put away', 0, bin, lot.bin ? `${lot.bin} ke ${bin}` : null, u.code);
    }
    for (const sku of new Set(lots.map((l) => l.sku_code))) await recount(db, sku);
  });
  return c.json(many ? { ok: true, count: codes.length } : { ok: true });
});

// ---- Pemakaian per roll: produksi, test print, reject, waste dicatat terpisah ----
inventoryRoutes.post('/use', async (c) => {
  await allow(c, USERS_OF_STOCK, 'stok');
  const b = await readJson(c);
  const requestKey = reqStr(b, 'request_key', 64);
  const code = reqStr(b, 'lot', 40);
  const { parts, note } = partsOf(b);
  const orderNo = optStr(b, 'order_no', 40);
  const u = c.get('user');
  const result = await c.env.DB.tx(async (db) => {
    if (await db.prepare('SELECT 1 FROM stock_ledger WHERE request_key = ?').bind(requestKey).first()) return { ok: true, duplicate: true };
    const lot = await lotOf(db, code);
    if (lot.status !== 'tersedia') throw conflict(lot.status === 'menunggu' ? 'Roll belum di-put away' : 'Roll ini sudah habis');
    if (orderNo && !(await db.prepare('SELECT 1 FROM orders WHERE order_no = ?').bind(orderNo).first())) throw bad('Nomor order tidak ditemukan');
    const left = await consume(db, lot, parts, orderNo ?? 'manual', note, u.code, requestKey);
    return { ok: true, left };
  });
  return c.json(result, 201);
});

// Reject atau refund yang diketahui belakangan, dari hasil produksi sebuah order.
inventoryRoutes.post('/reclass', async (c) => {
  await allow(c, USERS_OF_STOCK, 'stok');
  const b = await readJson(c);
  const orderNo = reqStr(b, 'order_no', 40);
  const type = oneOf(b, 'type', ['Reject', 'Refund'] as const);
  const meter = amount(b.meter, 'Meter');
  const reason = reqStr(b, 'reason', 300);
  if (!meter) throw bad('Isi meter lebih dari 0');
  const moved = await c.env.DB.tx(async (db) => {
    const n = await reclassify(db, orderNo, type, meter, reason, c.get('user').code);
    if (n < meter - 1e-9) throw conflict(`Pemakaian produksi order ini hanya ${n} m`);
    await audit(db, c.get('user').id, 'stock_reclass', 'order', orderNo, { type, meter });
    return n;
  });
  return c.json({ ok: true, moved }, 201);
});

// Kemasan (tinta, powder, kertas pelindung) atau sisa ujung roll dinyatakan habis.
inventoryRoutes.post('/empty', async (c) => {
  await allow(c, USERS_OF_STOCK, 'stok');
  const b = await readJson(c);
  const code = reqStr(b, 'lot', 40);
  const u = c.get('user');
  await c.env.DB.tx(async (db) => {
    const lot = await lotOf(db, code);
    if (lot.status !== 'tersedia') throw conflict('Hanya roll yang tersedia yang dapat ditandai habis');
    await entry(db, lot.sku_code, code, 'Habis', -lot.qty_left, 'manual', optStr(b, 'note', 300), u.code);
    await db.prepare("UPDATE lots SET qty_left = 0, status = 'habis' WHERE id = ?").bind(lot.id).run();
    await recount(db, lot.sku_code);
  });
  return c.json({ ok: true });
});

// Stock opname per roll: hanya SPV, dengan alasan.
inventoryRoutes.post('/adjust', async (c) => {
  await allow(c, ['spv'], 'stok');
  const b = await readJson(c);
  const code = reqStr(b, 'lot', 40);
  const actual = amount(b.qty, 'Sisa aktual');
  const note = reqStr(b, 'note', 300);
  const u = c.get('user');
  await c.env.DB.tx(async (db) => {
    const lot = await lotOf(db, code);
    if (lot.status === 'menunggu') throw conflict('Roll belum di-put away');
    const delta = round3(actual - lot.qty_left);
    if (!delta) throw conflict('Sisa aktual sama dengan catatan');
    await entry(db, lot.sku_code, code, 'Opname', delta, 'opname', note, u.code);
    await db.prepare('UPDATE lots SET qty_left = ?, status = ? WHERE id = ?').bind(actual, actual > 0 ? 'tersedia' : 'habis', lot.id).run();
    await recount(db, lot.sku_code);
    await audit(db, u.id, 'stock_adjusted', 'lot', code, { delta });
  });
  return c.json({ ok: true });
});

// Adjustment stok: mengaktualkan stok setelah stock opname / cycle count. SKU, jumlah (+ / -), alasan.
// Tercatat di kartu stok sebagai "Adjustment" (No ADJ-YYMMDD-NN) dan masuk Report. Minus dari roll terpilih atau otomatis dari yang tertua
// (yang terpasang di mesin paling akhir); plus ke roll terpilih atau sebagai kemasan baru di bin terpilih. Versi Apps Script: adjustment_.
export const ADJUSTERS: Role[] = ['gudang', 'spv', 'manager', 'fat'];
export const ADJ_REASONS = ['Hasil cycle count', 'Hasil stock opname', 'Barang rusak', 'Barang hilang', 'Barang ditemukan', 'Salah input', 'Lainnya'] as const;
inventoryRoutes.post('/adjustment', async (c) => {
  await allow(c, ADJUSTERS);
  const u = c.get('user');
  if (u.role !== 'master') {
    const pages = await pagesOf(c.env.DB, u.role);
    if (!pages.includes('stok') && !pages.includes('cycle')) throw forbidden('Menu ini tidak diizinkan untuk peran Anda');
  }
  const b = await readJson(c);
  const key = reqStr(b, 'request_key', 64);
  const code = reqStr(b, 'sku', 60);
  const qty = b.qty;
  if (typeof qty !== 'number' || !Number.isFinite(qty) || qty === 0 || Math.abs(qty) > 1e6 || Math.abs(round3(qty) - qty) > 1e-9) throw bad('Jumlah adjustment diisi angka selain 0 (minus untuk mengurangi), maksimal 3 angka desimal');
  const reason = oneOf(b, 'reason', ADJ_REASONS);
  const note = reqStr(b, 'note', 300);
  const lotCode = b.lot == null || b.lot === '' ? null : reqStr(b, 'lot', 40);
  const out = await c.env.DB.tx(async (db) => {
    const dup = await db.prepare("SELECT ref FROM stock_ledger WHERE request_key = ? AND type = 'Adjustment' LIMIT 1").bind(key).first<any>();
    if (dup) return { ok: true, duplicate: true, no: dup.ref };
    const sku = await db.prepare('SELECT * FROM skus WHERE code = ? FOR UPDATE').bind(code).first<any>();
    if (!sku) throw notFound('SKU tidak ditemukan');
    if (sku.kind && sku.kind !== 'rm') throw bad('Adjustment hanya untuk bahan baku (barang jadi dan jasa tidak punya stok roll)');
    await db.prepare('SELECT pg_advisory_xact_lock(7312)').run(); // satu nomor ADJ pada satu waktu
    const day = localDay(now(), calendarOf(await loadSettings(db)));
    const pre = `ADJ-${day.slice(2, 4)}${day.slice(5, 7)}${day.slice(8, 10)}-`;
    const seen = await db.prepare("SELECT DISTINCT ref FROM stock_ledger WHERE type = 'Adjustment' AND ref LIKE ?").bind(pre + '%').all<any>();
    const no = pre + String(seen.results.reduce((a, x) => Math.max(a, Number(String(x.ref).slice(pre.length)) || 0), 0) + 1).padStart(2, '0');
    const text = `${reason}: ${note}`, done: { lot: string; qty: number }[] = [];
    const put = async (lot: string, d: number) => { await entry(db, code, lot, 'Adjustment', d, no, text, u.code, key); done.push({ lot, qty: d }); };
    const pick = async (lc: string) => {
      const l = await lotOf(db, lc);
      if (l.sku_code !== code) throw bad(`${lc} bukan milik SKU ${code}`);
      if (l.status === 'habis' && qty < 0) throw conflict(`${lc} sudah habis`);
      return l;
    };
    if (qty < 0) {
      let need = -qty;
      const list = lotCode ? [await pick(lotCode)] : (await db.prepare(
        `SELECT l.* FROM lots l WHERE l.sku_code = ? AND l.status = 'tersedia' AND l.qty_left > 0
         ORDER BY (EXISTS (SELECT 1 FROM supply_loads s WHERE s.lot_code = l.lot_code AND s.unloaded_at IS NULL) OR EXISTS (SELECT 1 FROM film_loads f WHERE f.lot_code = l.lot_code AND f.unloaded_at IS NULL)), l.received_at, l.lot_code FOR UPDATE`,
      ).bind(code).all<any>()).results;
      const have = round3(list.reduce((a, l) => a + Number(l.qty_left), 0));
      if (have < need - 1e-9) throw conflict(`Stok ${lotCode ?? sku.name} hanya ${have} ${sku.unit}, tidak bisa dikurangi ${need} ${sku.unit}`);
      for (const l of list) {
        if (need <= 1e-9) break;
        const take = round3(Math.min(need, Number(l.qty_left))), left = round3(Number(l.qty_left) - take);
        if (take <= 0) continue;
        await put(l.lot_code, -take);
        await db.prepare('UPDATE lots SET qty_left = ?, status = ? WHERE id = ?').bind(left, left > 0 ? l.status : l.status === 'menunggu' ? 'menunggu' : 'habis', l.id).run();
        need = round3(need - take);
      }
    } else if (lotCode) {
      const l = await pick(lotCode), back = l.status === 'habis';
      if (back && !l.bin) throw conflict(`${lotCode} tidak punya bin. Tambahkan sebagai kemasan baru`);
      await put(l.lot_code, qty);
      await db.prepare('UPDATE lots SET qty_left = ?, status = ? WHERE id = ?').bind(round3(Number(l.qty_left) + qty), back ? 'tersedia' : l.status, l.id).run();
    } else {
      const bin = reqStr(b, 'bin', 30).toUpperCase();
      if (!(await db.prepare('SELECT 1 FROM bins WHERE code = ?').bind(bin).first())) throw bad('Bin belum terdaftar di Master Bin');
      const lc = no + '-01';
      await db.prepare("INSERT INTO lots (lot_code, sku_code, batch, qty_initial, qty_left, bin, status, supplier, doc_no, received_by, received_at, putaway_by, putaway_at, request_key) VALUES (?,?,?,?,?,?, 'tersedia', 'Adjustment', ?,?,?,?,?,?)")
        .bind(lc, code, no, qty, qty, bin, reason, u.code, now(), u.code, now(), key).run();
      await put(lc, qty);
    }
    await recount(db, code);
    await audit(db, u.id, 'stock_adjustment', 'sku', code, { no, qty, reason, lots: done.map((x) => x.lot) });
    return { ok: true, no, lots: done };
  });
  return c.json(out, 201);
});
