// Moka POS: tarik nota yang berisi item DTF (hanya baca) untuk dicocokkan dengan pembayaran.
// Environment server: MOKA_ACCESS_TOKEN dan MOKA_OUTLET_IDS (ID outlet dipisah koma). Sama dengan Code.gs.
import { Hono } from 'hono';
import { allow, authn, conflict, HttpError, loadSettings, now, numericSettings, type AppEnv } from '../core.ts';
import type { Db } from '../db.ts';
import { CANVAS_CM, RETAIL, newResi } from '../domain.ts';
import { localDay } from '../lib/calendar.ts';

const MOKA_API = process.env.MOKA_API_URL || 'https://api.mokapos.com'; // MOKA_API_URL hanya untuk uji
const LOOKBACK_S = 2 * 86400;

type Line = { item_name?: string; category_name?: string; quantity?: number; net_sales?: number; refunded_quantity?: number };

export function isDtfLine(c: Line) {
  const name = String(c.item_name ?? ''), cat = String(c.category_name ?? '');
  if (/DEFECT|BUNDLING|REJECT/i.test(name + ' ' + cat)) return false;
  return /MAKLON DTF/i.test(cat) || /\bDTF\b/i.test(name);
}

/** Ringkas satu nota Moka: hanya baris DTF. null = nota tanpa item DTF. */
export function mokaNote(p: any, outlet: string) {
  const lines: Line[] = (p.checkouts ?? []).filter(isDtfLine);
  if (!lines.length) return null;
  const items = lines.map((c) => ({ name: c.item_name, qty: Number(c.quantity) || 0, net: Number(c.net_sales) || 0, refunded: Number(c.refunded_quantity) || 0 }));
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
const MOKA_RETAIL: Record<string, string> = { 'DTF LOGO': 'DTF Logo', 'DTF A': 'DTF A', 'DTF B': 'DTF B', 'DTF C': 'DTF C', 'DTF D': 'DTF D' };
const r2 = (n: number) => Math.round(n * 100) / 100;
/** Item order dari baris DTF nota. MAKLON DTF: qty meter (Moka: 4 = 4 meter). Ukuran retail: pcs, panjang film dari tata letak kanvas. */
export function mokaItems(lines: { name?: string; qty?: number; net?: number; refunded?: number }[]) {
  const items: { name: string; qty: number; unit: string; price: number; meter: number }[] = [];
  let maklon = false;
  for (const i of lines) {
    const qty = (Number(i.qty) || 0) - (Number(i.refunded) || 0), net = Number(i.net) || 0, key = String(i.name ?? '').trim().toUpperCase();
    if (qty <= 0) continue;
    if (/MAKLON/.test(key)) { maklon = true; const m = r2(qty); items.push({ name: 'DTF maklon per meter', qty: m, unit: 'meter', price: m ? Math.round(net / m) : 0, meter: m }); continue; }
    const size = MOKA_RETAIL[key], d = size ? RETAIL[size] : undefined;
    let meter = 0;
    if (d) { let best = Infinity; for (const [a, l] of [[d.w, d.l], [d.l, d.w]]) { const per = Math.floor(CANVAS_CM / a); if (per > 0) best = Math.min(best, Math.ceil(qty / per) * l); } meter = best / 100; }
    items.push({ name: size || String(i.name), qty, unit: 'pcs', price: Math.round(net / qty), meter });
  }
  return { items, type: maklon ? 'maklon' : 'retail' };
}
const norm = (t: unknown) => String(t ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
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
  const built = mokaItems(JSON.parse(note.items || '[]'));
  if (!built.items.length) return null;
  const t = now();
  const meter = r2(built.items.reduce((a, i) => a + i.meter, 0));
  const cu = await mokaCustomer(db, note.customer);
  const track = newResi();
  const r = await db.prepare(
    `INSERT INTO orders (order_no, track_code, type, service, customer_id, customer_name, wa, source, store, items, meter, total, file_ref, file_key,
       deadline, note, status, stage, created_by, created_at, request_key, files, film_m, moka_ref) VALUES (?,?,?, 'dtf', ?,?,?, 'Moka', NULL, ?,?,?, ?, NULL, NULL, ?, 'bayar', 'dtf', 'MOKA', ?,?,?,?,?)`,
  ).bind('TMP-' + track, track, built.type, cu?.id ?? null, cu?.name ?? (note.customer || 'Customer Moka'), cu?.wa ?? '', JSON.stringify(built.items), meter, note.dtf_total, String(note.customer || 'Customer Moka').trim().slice(0, 300) || 'Customer Moka',
    'Nota Moka ' + note.payment_no + (note.outlet ? ' · ' + note.outlet : ''), t, 'moka:' + note.payment_no, 1, meter, note.payment_no).run(); // isi otomatis: file = nama customer nota, 1 file, area print = meter
  const id = r.meta.last_row_id;
  await db.prepare('UPDATE orders SET order_no = ? WHERE id = ?').bind(`SDP-${localDay(t).slice(2).replace(/-/g, '')}-${String(id).padStart(3, '0')}`, id).run();
  if (cu) await db.prepare('UPDATE customers SET last_visit = ? WHERE id = ?').bind(localDay(t), cu.id).run();
  return id;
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
  let added = 0, seen = 0, orders = 0, settled = 0;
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
        const r = await db.prepare(
          `INSERT INTO moka_notes (payment_no, outlet_id, outlet, created_at, customer, total, dtf_total, items, refunded, paid, synced_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT (payment_no) DO UPDATE SET total = excluded.total, dtf_total = excluded.dtf_total, items = excluded.items, refunded = excluded.refunded, paid = excluded.paid, customer = excluded.customer, synced_at = excluded.synced_at
           RETURNING (xmax = 0) AS inserted`,
        ).bind(v.payment_no, v.outlet_id, v.outlet, v.created_at, v.customer, v.total, v.dtf_total, v.items, v.refunded, v.paid, now()).first<{ inserted: boolean }>();
        if (r?.inserted) added++;
        if (v.refunded) continue;
        let orderId = (await db.prepare('SELECT id FROM orders WHERE moka_ref = ?').bind(v.payment_no).first<{ id: number }>())?.id ?? null;
        if (!orderId && cfg.autoOrder) { orderId = await mokaOrder(db, v); if (orderId) orders++; }
        if (orderId && cfg.autoLunas && v.paid && (await mokaSettle(db, orderId, v))) settled++;
      }
      url = data.completed === false && data.next_url ? String(data.next_url).replace(/access_token=[^&]*&?/, '') : null;
    }
  }
  await db.prepare("INSERT INTO settings (key, value) VALUES ('moka_synced_at', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(String(t)).run();
  await db.prepare('UPDATE moka_notes n SET payment_id = p.id FROM payments p WHERE p.moka_ref = n.payment_no AND n.payment_id IS NULL').run();
  // Order Moka yang sudah lunas tapi masih tertahan (aturan lama: menunggu file desain) dimasukkan ke antrian.
  await db.prepare(
    "UPDATE orders o SET status = 'antrian', approved_at = ? WHERE o.source = 'Moka' AND o.status = 'bayar' AND o.total <= (SELECT COALESCE(SUM(amount),0) FROM payments p WHERE p.order_id = o.id)",
  ).bind(now()).run();
  return { ok: true, added, seen, orders, settled, at: t * 1000 };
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
