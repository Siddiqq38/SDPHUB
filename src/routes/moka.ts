// Moka POS: tarik nota yang berisi item DTF (hanya baca) untuk dicocokkan dengan pembayaran.
// Environment server: MOKA_ACCESS_TOKEN dan MOKA_OUTLET_IDS (ID outlet dipisah koma). Sama dengan Code.gs.
import { Hono } from 'hono';
import { allow, authn, conflict, HttpError, loadSettings, now, numericSettings, type AppEnv } from '../core.ts';
import type { Db } from '../db.ts';
import { CANVAS_CM, RETAIL, newResi } from '../domain.ts';
import { localDay } from '../lib/calendar.ts';
import { SIZE_SKU } from '../lib/sold.ts';

const MOKA_API = process.env.MOKA_API_URL || 'https://api.mokapos.com'; // MOKA_API_URL hanya untuk uji
const LOOKBACK_S = 2 * 86400;

type Line = { item_name?: string; category_name?: string; quantity?: number; net_sales?: number; refunded_quantity?: number; sku?: string };

// Bahan baku DTF yang ikut terdaftar di Moka (tinta, PET film, powder, cairan) bukan order cetak.
const RM_NAME = /^(TINTA|PET FILM|POWDER|CAIRAN)\b/i, RM_SKU = /^SDP-DTF-(FLM|INK|PWD|CLN)-/i;
export function isDtfLine(c: Line) {
  const name = String(c.item_name ?? ''), cat = String(c.category_name ?? ''), sku = String(c.sku ?? '').trim();
  if (/DEFECT|BUNDLING|REJECT|RAW MATERIAL/i.test(name + ' ' + cat) || RM_NAME.test(name.trim()) || RM_SKU.test(sku)) return false;
  return /MAKLON DTF/i.test(cat) || /\bDTF\b/i.test(name) || /^SDP-DTF-/i.test(sku);
}

/** Ringkas satu nota Moka: hanya baris DTF. null = nota tanpa item DTF. */
export function mokaNote(p: any, outlet: string) {
  const lines: Line[] = (p.checkouts ?? []).filter(isDtfLine);
  if (!lines.length) return null;
  const items = lines.map((c) => {
    const v: { name?: string; qty: number; net: number; refunded: number; sku?: string } = { name: c.item_name, qty: Number(c.quantity) || 0, net: Number(c.net_sales) || 0, refunded: Number(c.refunded_quantity) || 0 };
    const sku = String(c.sku ?? '').trim().toUpperCase().slice(0, 40);
    if (sku) v.sku = sku;
    return v;
  });
  return {
    payment_no: String(p.payment_no ?? '').toUpperCase(), outlet_id: String(p.outlet_id ?? ''), outlet,
    created_at: Date.parse(p.created_at) || now(), customer: String(p.customer_name ?? '').slice(0, 150),
    total: Number(p.total_collected) || 0, dtf_total: items.reduce((a, i) => a + i.net, 0),
    items: JSON.stringify(items), refunded: p.is_refunded ? 1 : 0, paid: mokaPaid(p) ? 1 : 0,
  };
}

/** Lunas di Moka: uang diterima penuh (invoice: catatan pembayaran >= total). */
export function mokaPaid(p: any) {
  const total = Number(p.total_collected) || 0;
  if (!(total > 0) || p.is_refunded) return false;
  if (p.payment_type !== 'invoice') return true;
  return (p.invoice_payment_records ?? []).reduce((a: number, r: any) => a + (Number(r.amount_received) || 0), 0) >= total;
}
const r2 = (n: number) => Math.round(n * 100) / 100;
const norm = (t: unknown) => String(t ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
// Item Moka ke SKU SDPHUB. Urutan: kolom SKU di Moka (sama dengan kode SKU SDPHUB), lalu nama item tanpa akhiran "(int)" = nama SKU.
// Ukuran retail punya panjang film dari tata letak kanvas; item DTF lain (HURUF, CUSTOM) belum punya ukuran: area 0, CS isi di Ubah order Moka.
export const MAKLON_SKU = 'SDP-DTF-MKL-CM';
export const NO_AREA = 'Ukuran item belum dikenal: CS isi area desain di Ubah order Moka';
const DEFAULT_SKUS = [{ code: MAKLON_SKU, name: 'MAKLON DTF' }, ...Object.entries(SIZE_SKU).map(([code, size]) => ({ code, name: size.toUpperCase() }))];
const baseName = (name: unknown) => norm(String(name ?? '').replace(/\(\s*INT(ERNAL)?\s*\)/gi, ' '));
export function mokaSkuOf(line: { name?: string; sku?: string }, skus: { code: string; name: string }[] = DEFAULT_SKUS): string | null {
  const code = String(line.sku ?? '').trim().toUpperCase();
  if (code && skus.some((k) => k.code === code)) return code;
  const n = baseName(line.name);
  return (n && skus.find((k) => norm(k.name) === n)?.code) || null;
}
/** MAKLON DTF dinotakan di Moka dalam cm (500 = 5 m, Rp230/cm). Order menyimpan meter: qty / 100. Sama dengan mokaMaklonM_ di Code.gs. */
export const maklonMeters = (qty: number) => qty / 100;
type NoteLine = { name?: string; qty?: number; net?: number; refunded?: number; sku?: string };
/** Item order dari baris DTF nota. MAKLON DTF: qty cm (Moka: 500 = 5 meter). Ukuran retail: pcs, panjang film dari tata letak kanvas. */
export function mokaItems(lines: NoteLine[], skus?: { code: string; name: string }[]) {
  const items: { name: string; qty: number; unit: string; price: number; meter: number; sku?: string }[] = [];
  let maklon = false, unknown = 0;
  for (const i of lines) {
    const qty = (Number(i.qty) || 0) - (Number(i.refunded) || 0), net = Number(i.net) || 0, key = baseName(i.name);
    if (qty <= 0) continue;
    const sku = mokaSkuOf(i, skus);
    if (sku === MAKLON_SKU || /MAKLON/.test(key)) { maklon = true; const m = r2(maklonMeters(qty)); items.push({ name: 'DTF maklon per meter', qty: m, unit: 'meter', price: m ? Math.round(net / m) : 0, meter: m, sku: MAKLON_SKU }); continue; }
    const size = sku ? SIZE_SKU[sku] : undefined, d = size ? RETAIL[size] : undefined;
    let meter = 0;
    if (d) { let best = Infinity; for (const [a, l] of [[d.w, d.l], [d.l, d.w]]) { const per = Math.floor(CANVAS_CM / a); if (per > 0) best = Math.min(best, Math.ceil(qty / per) * l); } meter = best / 100; }
    else unknown++;
    const it: (typeof items)[number] = { name: size || String(i.name), qty, unit: 'pcs', price: Math.round(net / qty), meter };
    if (sku) it.sku = sku;
    items.push(it);
  }
  return { items, type: maklon ? 'maklon' : 'retail', unknown };
}
/** Customer Moka ke database Print Hub: nama sama (tanpa tanda baca), atau kata pertama = kode. */
async function mokaCustomer(db: Db, name: string) {
  const n = norm(name);
  if (!n) return null;
  const first = String(name).trim().split(/\s+/)[0].toUpperCase();
  const rows = (await db.prepare("SELECT id, code, name, wa FROM customers WHERE status <> 'ditolak'").all<any>()).results;
  return rows.find((c) => norm(c.name) === n) ?? rows.find((c) => String(c.code).toUpperCase() === first) ?? null;
}
async function mokaOrder(db: Db, note: any) {
  if (await db.prepare('SELECT 1 FROM orders WHERE moka_ref = ?').bind(note.payment_no).first()) return null;
  if (await db.prepare('SELECT 1 FROM payments WHERE moka_ref = ?').bind(note.payment_no).first()) return null; // sudah dicatat CS di order manual
  const skus = (await db.prepare('SELECT code, name FROM skus').all<{ code: string; name: string }>()).results;
  const built = mokaItems(JSON.parse(note.items || '[]'), skus);
  if (!built.items.length) return null;
  const t = now();
  const meter = r2(built.items.reduce((a, i) => a + i.meter, 0));
  const cu = await mokaCustomer(db, note.customer);
  const track = newResi();
  const r = await db.prepare(
    `INSERT INTO orders (order_no, track_code, type, service, customer_id, customer_name, wa, source, store, items, meter, total, file_ref, file_key,
       deadline, note, status, stage, created_by, created_at, request_key, files, film_m, moka_ref) VALUES (?,?,?, 'dtf', ?,?,?, 'Moka', NULL, ?,?,?, ?, NULL, NULL, ?, 'bayar', 'dtf', 'MOKA', ?,?,?,?,?)`,
  ).bind('TMP-' + track, track, built.type, cu?.id ?? null, cu?.name ?? (note.customer || 'Customer Moka'), cu?.wa ?? '', JSON.stringify(built.items), meter, note.dtf_total, String(note.customer || 'Customer Moka').trim().slice(0, 300) || 'Customer Moka',
    'Nota Moka ' + note.payment_no + (note.outlet ? ' · ' + note.outlet : '') + (built.unknown ? ' · ' + NO_AREA : ''), t, 'moka:' + note.payment_no, 1, meter, note.payment_no).run(); // isi otomatis: file = nama customer nota, 1 file, area print = meter
  const id = r.meta.last_row_id;
  await db.prepare('UPDATE orders SET order_no = ? WHERE id = ?').bind(`SDP-${localDay(t).slice(2).replace(/-/g, '')}-${String(id).padStart(3, '0')}`, id).run();
  if (cu) await db.prepare('UPDATE customers SET last_visit = ? WHERE id = ?').bind(localDay(t), cu.id).run();
  return id;
}
/** Order Moka yang belum mulai dicetak: boleh dihitung ulang dari nota atau dibatalkan karena refund. */
const isOpen = (o: any) => o.source === 'Moka' && ['bayar', 'antrian'].includes(o.status) && !o.started_at && o.rework_m == null;
/** Nota diubah di Moka (qty / item): order yang belum dicetak dihitung ulang. Selisih area print (margin dari CS) dipertahankan. */
async function mokaRecalc(db: Db, orderId: number, note: any) {
  const o = await db.prepare('SELECT * FROM orders WHERE id = ? FOR UPDATE').bind(orderId).first<any>();
  if (!o || !isOpen(o)) return false;
  const skus = (await db.prepare('SELECT code, name FROM skus').all<{ code: string; name: string }>()).results;
  const built = mokaItems(JSON.parse(note.items || '[]'), skus);
  if (!built.items.length) return false;
  const meter = r2(built.items.reduce((a, i) => a + i.meter, 0)), extra = Math.max(0, Number(o.film_m ?? o.meter) - Number(o.meter));
  await db.prepare('UPDATE orders SET items = ?, type = ?, meter = ?, film_m = ?, total = ? WHERE id = ?').bind(JSON.stringify(built.items), built.type, meter, r2(meter + extra), note.dtf_total, orderId).run();
  return true;
}
/** Nota direfund di Moka: order yang belum dicetak dibatalkan (Loss Sales 'Customer batal'). Yang sudah dicetak hanya diberi catatan. */
async function mokaCancel(db: Db, orderId: number | null, note: any) {
  if (!orderId) return false;
  const o = await db.prepare('SELECT * FROM orders WHERE id = ? FOR UPDATE').bind(orderId).first<any>();
  if (!o || o.status === 'ditolak') return false;
  const tag = 'REFUND di Moka', text = ((o.note ? o.note + ' · ' : '') + tag).slice(0, 500);
  if (!isOpen(o)) {
    if (!String(o.note ?? '').includes(tag)) await db.prepare('UPDATE orders SET note = ? WHERE id = ?').bind(text, orderId).run();
    return false;
  }
  await db.prepare("UPDATE orders SET status = 'ditolak', note = ? WHERE id = ?").bind(text, orderId).run();
  await db.prepare("INSERT INTO logs (order_no, type, reason, value, counted, by_user, at) VALUES (?, 'Loss Sales', ?, ?, 1, 'MOKA', ?)").bind(o.order_no, 'Customer batal (refund nota Moka ' + note.payment_no + ')', o.total, now()).run();
  return true;
}
/** Lunas otomatis: pembayaran sebesar sisa tagihan atas nama MOKA. */
async function mokaSettle(db: Db, orderId: number, note: any) {
  const o = await db.prepare('SELECT * FROM orders WHERE id = ? FOR UPDATE').bind(orderId).first<any>();
  const paid = (await db.prepare('SELECT COALESCE(SUM(amount),0) s FROM payments WHERE order_id = ?').bind(orderId).first<{ s: number }>())!.s;
  const left = o.total - paid;
  if (left <= 0 || o.status === 'ditolak') return false;
  await db.prepare("INSERT INTO payments (order_id, amount, method, by_user, at, request_key, moka_ref) VALUES (?,?, 'Moka', 'MOKA', ?,?,?)").bind(orderId, left, now(), 'moka:' + note.payment_no, note.payment_no).run();
  if (o.status === 'bayar' && (o.file_ref || o.file_key)) await db.prepare("UPDATE orders SET status = 'antrian', approved_at = ? WHERE id = ?").bind(now(), orderId).run();
  return true;
}

function config() {
  const token = process.env.MOKA_ACCESS_TOKEN;
  const outlets = String(process.env.MOKA_OUTLET_IDS ?? '').split(',').map((x) => x.trim()).filter((x) => /^\d+$/.test(x));
  return { token, outlets, ok: !!token && outlets.length > 0, autoOrder: process.env.MOKA_AUTO_ORDER === '1', autoLunas: process.env.MOKA_AUTO_LUNAS === '1' };
}

async function mokaGet(token: string, url: string) {
  const res = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  if (!res.ok) throw new HttpError(502, `Moka menolak permintaan (${res.status}). Cek token dan ID outlet.`);
  return (await res.json()) as any;
}

export async function mokaSync(db: Db) {
  const cfg = config();
  if (!cfg.ok) throw conflict('Sambungan Moka belum diatur: isi MOKA_ACCESS_TOKEN dan MOKA_OUTLET_IDS');
  const t = Math.floor(now() / 1000);
  const last = Number((await db.prepare("SELECT value FROM settings WHERE key = 'moka_synced_at'").first<{ value: string }>())?.value) || 0;
  const since = last ? last - 3600 : t - LOOKBACK_S;
  let added = 0, seen = 0, orders = 0, settled = 0, cancelled = 0, updated = 0;
  for (const oid of cfg.outlets) {
    let name = '';
    try { name = (await mokaGet(cfg.token!, `${MOKA_API}/v1/outlets/${oid}`)).data?.name ?? ''; } catch { name = ''; }
    let url: string | null = `${MOKA_API}/v2/outlets/${oid}/reports/get_latest_transactions?per_page=100&since=${since}&until=${t}`;
    for (let page = 0; url && page < 30; page++) {
      const data: any = (await mokaGet(cfg.token!, url)).data ?? {};
      for (const p of data.payments ?? []) {
        seen++;
        const v = mokaNote(p, name);
        if (!v || !v.payment_no) continue;
        const old = await db.prepare('SELECT items, dtf_total FROM moka_notes WHERE payment_no = ?').bind(v.payment_no).first<{ items: string; dtf_total: number }>();
        const changed = !!old && (old.items !== v.items || Number(old.dtf_total) !== v.dtf_total);
        const r = await db.prepare(
          `INSERT INTO moka_notes (payment_no, outlet_id, outlet, created_at, customer, total, dtf_total, items, refunded, paid, synced_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT (payment_no) DO UPDATE SET total = excluded.total, dtf_total = excluded.dtf_total, items = excluded.items, refunded = excluded.refunded, paid = excluded.paid, customer = excluded.customer, synced_at = excluded.synced_at
           RETURNING (xmax = 0) AS inserted`,
        ).bind(v.payment_no, v.outlet_id, v.outlet, v.created_at, v.customer, v.total, v.dtf_total, v.items, v.refunded, v.paid, now()).first<{ inserted: boolean }>();
        if (r?.inserted) added++;
        let orderId = (await db.prepare('SELECT id FROM orders WHERE moka_ref = ?').bind(v.payment_no).first<{ id: number }>())?.id ?? null;
        if (v.refunded) { if (await mokaCancel(db, orderId, v)) cancelled++; continue; }
        if (orderId && changed && (await mokaRecalc(db, orderId, v))) updated++;
        if (!orderId && cfg.autoOrder) { orderId = await mokaOrder(db, v); if (orderId) orders++; }
        if (orderId && cfg.autoLunas && v.paid && (await mokaSettle(db, orderId, v))) settled++;
      }
      url = data.completed === false && data.next_url ? String(data.next_url).replace(/access_token=[^&]*&?/, '') : null;
    }
  }
  await db.prepare("INSERT INTO settings (key, value) VALUES ('moka_synced_at', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(String(t)).run();
  await db.prepare('UPDATE moka_notes n SET payment_id = p.id FROM payments p WHERE p.moka_ref = n.payment_no AND n.payment_id IS NULL').run();
  // Order maklon Moka yang belum dicetak dengan meter lama (qty cm terbaca meter): hitung ulang (qty cm / 100).
  const stale = (await db.prepare("SELECT o.id, o.meter, n.payment_no, n.items, n.dtf_total FROM orders o JOIN moka_notes n ON n.payment_no = o.moka_ref WHERE o.source = 'Moka' AND o.type = 'maklon' AND o.status IN ('bayar', 'antrian') AND o.started_at IS NULL AND o.rework_m IS NULL").all<any>()).results;
  const skuList = (await db.prepare('SELECT code, name FROM skus').all<{ code: string; name: string }>()).results;
  for (const o of stale) {
    const built = mokaItems(JSON.parse(o.items || '[]'), skuList), meter = r2(built.items.reduce((a, i) => a + i.meter, 0));
    if (built.type === 'maklon' && meter > 0 && Math.abs(meter - Number(o.meter)) > 1e-9) await mokaRecalc(db, o.id, o);
  }
  // Order Moka yang sudah lunas tapi masih tertahan (aturan lama: menunggu file desain) dimasukkan ke antrian.
  await db.prepare(
    "UPDATE orders o SET status = 'antrian', approved_at = ? WHERE o.source = 'Moka' AND o.status = 'bayar' AND o.total <= (SELECT COALESCE(SUM(amount),0) FROM payments p WHERE p.order_id = o.id)",
  ).bind(now()).run();
  return { ok: true, added, seen, orders, settled, cancelled, updated, at: t * 1000 };
}

export async function mokaState(db: Db) {
  const since = now() - 14 * 864e5;
  const rows = (await db.prepare(
    'SELECT n.*, EXISTS (SELECT 1 FROM payments p WHERE p.moka_ref = n.payment_no) AS used FROM moka_notes n WHERE n.created_at >= ? ORDER BY n.created_at DESC',
  ).bind(since).all<any>()).results;
  const synced = Number((await db.prepare("SELECT value FROM settings WHERE key = 'moka_synced_at'").first<{ value: string }>())?.value) || 0;
  return {
    configured: config().ok, autoOrder: config().autoOrder, autoLunas: config().autoLunas, synced: synced * 1000,
    notes: rows.map((n) => ({ no: n.payment_no, outlet: n.outlet, at: n.created_at, customer: n.customer, total: n.total, dtf: n.dtf_total, items: JSON.parse(n.items || '[]'), refunded: !!n.refunded, paid: !!n.paid, matched: !!n.used })),
  };
}

export const mokaRoutes = new Hono<AppEnv>();
mokaRoutes.use('*', authn);
mokaRoutes.post('/sync', async (c) => {
  await allow(c, ['cs', 'fat', 'spv', 'manager'], 'bayar');
  return c.json(await mokaSync(c.env.DB));
});
