// Booking kapasitas oleh customer: customer (atau CS/SPV atas nama customer) menahan slot di Capacity Board.
// Booking hangus otomatis setelah Pengaturan bookingMin menit (default 30) bila belum jadi order; order yang ditautkan
// mewarisi urutan antrian booking. Versi Apps Script-nya (bookings_) di apps-script/Code.gs harus sama.
import { Hono } from 'hono';
import { allow, audit, authn, bad, calendarOf, conflict, forbidden, intParam, loadSettings, notFound, now, numericSettings, oneOf, optStr, readJson, reqNum, reqStr, type AppEnv, type AuthUser } from '../core.ts';
import type { Db } from '../db.ts';
import { localDay } from '../lib/calendar.ts';
import { bkActive, readyFor, type BookingRow } from '../lib/capacity.ts';
import { activeJobs, planConfig } from './capacity.ts';
import { maintDown } from './maintenance.ts';

const STAFF = ['cs', 'spv'] as const;
const DONE_STATUS = ['produksi', 'curing', 'qc', 'serah', 'selesai', 'ditolak'];

/** Booking dari database (angka BIGINT dibaca sebagai teks oleh pg). */
export async function bookingRows(db: Db, where = '', ...binds: unknown[]): Promise<BookingRow[]> {
  const rows = (await db.prepare(`SELECT * FROM bookings ${where}`).bind(...binds).all<any>()).results;
  return rows.map((r) => ({ ...r, id: Number(r.id), customer_id: Number(r.customer_id), meter: Number(r.meter), created_at: Number(r.created_at), expires_at: Number(r.expires_at), closed_at: r.closed_at == null ? null : Number(r.closed_at) }));
}
const bkStatus = (r: BookingRow, t: number) => (r.status === 'aktif' && r.expires_at <= t ? 'hangus' : r.status);
export const bkView = (r: any, t: number) => ({
  id: r.id, no: r.bk_no, custCode: r.customer_code, customer: r.customer_name, service: r.service, meter: r.meter, note: r.note ?? '', status: bkStatus(r, t),
  by: r.created_by, created: r.created_at, expires: r.expires_at, closedBy: r.closed_by ?? null, closed: r.closed_at ?? null, order: r.order_no ?? null,
});
/** Booking untuk Capacity Board staf: yang aktif dan 50 terakhir yang selesai. */
export async function bookingState(db: Db, t: number) {
  const rows = await bookingRows(db, "WHERE (status = 'aktif' AND expires_at > ?) OR id IN (SELECT id FROM bookings WHERE NOT (status = 'aktif' AND expires_at > ?) ORDER BY id DESC LIMIT 50) ORDER BY id DESC", t, t);
  return rows.map((r) => bkView(r, t));
}
/** Customer milik akun customer: kolom store = kode customer. */
export async function customerOf(db: Db, u: Pick<AuthUser, 'store'>) {
  const code = (u.store ?? '').trim().toUpperCase();
  return code ? db.prepare('SELECT id, code, name FROM customers WHERE UPPER(code) = ?').bind(code).first<{ id: number; code: string; name: string }>() : null;
}
/** Akun customer wajib menunjuk kode customer yang ada di Database Customer. */
export async function customerCode(db: Db, code: string | null): Promise<string> {
  const c = await customerOf(db, { store: code });
  if (!c) throw bad('Akun customer wajib diisi kode customer yang ada di Database Customer');
  return c.code;
}
async function sweep(db: Db, t: number) {
  await db.prepare("UPDATE bookings SET status = 'hangus', closed_at = expires_at, closed_by = 'SISTEM' WHERE status = 'aktif' AND expires_at <= ?").bind(t).run();
}
/** Tautkan booking ke order: booking selesai, order memakai urutan antrian booking bila lebih awal. */
async function link(db: Db, r: BookingRow, o: any, by: string, t: number) {
  if (!DONE_STATUS.includes(o.status) && r.created_at < Number(o.slot_at ?? o.created_at)) await db.prepare('UPDATE orders SET slot_at = ? WHERE id = ?').bind(r.created_at, o.id).run();
  await db.prepare("UPDATE bookings SET status = 'order', order_no = ?, closed_by = ?, closed_at = ? WHERE id = ?").bind(o.order_no, by, t, r.id).run();
}
/** Order baru dari Input Order untuk customer yang punya booking aktif layanan sama: otomatis ditautkan (booking terlama). */
export async function autoLink(db: Db, orderId: number, by: string): Promise<string | null> {
  const o = await db.prepare('SELECT id, order_no, service, status, customer_id, created_at, slot_at FROM orders WHERE id = ?').bind(orderId).first<any>();
  if (!o?.customer_id) return null;
  const t = now();
  const [r] = await bookingRows(db, "WHERE status = 'aktif' AND expires_at > ? AND customer_id = ? AND service = ? ORDER BY created_at, id LIMIT 1", t, o.customer_id, o.service);
  if (!r) return null;
  await link(db, r, o, by, t);
  return r.bk_no;
}

export const bookingRoutes = new Hono<AppEnv>();
bookingRoutes.use('*', authn);
const guard = async (c: any) => {
  const u = c.get('user') as AuthUser;
  if (u.role === 'customer') await allow(c, ['customer'], 'booking');
  else await allow(c, [...STAFF], 'papan');
  return u;
};

bookingRoutes.post('/', async (c) => {
  const u = await guard(c);
  const b = await readJson(c);
  const service = oneOf(b, 'service', ['dtf', 'sub'] as const);
  const meter = Math.round(reqNum(b, 'meter') * 100) / 100;
  const note = optStr(b, 'note', 300);
  const out = await c.env.DB.tx(async (db) => {
    await db.prepare('SELECT pg_advisory_xact_lock(7314)').run(); // satu nomor BK dan batas booking per customer
    const t = now();
    await sweep(db, t);
    const cust = u.role === 'customer' ? await customerOf(db, u) : await customerOf(db, { store: reqStr(b, 'customer_code', 40) });
    if (!cust) throw u.role === 'customer' ? forbidden('Akun ini belum terhubung ke data customer. Hubungi CS SDP.') : bad('Kode customer tidak ditemukan');
    const raw = await loadSettings(db), s = numericSettings(raw);
    if (meter < 0.1) throw bad('Panjang booking minimal 0,1 m');
    if (meter > s.bookingMaxM!) throw bad(`Panjang booking maksimal ${s.bookingMaxM} m. Untuk lebih panjang hubungi CS SDP.`);
    const mine = (await bookingRows(db, "WHERE customer_id = ? AND status = 'aktif' AND expires_at > ?", cust.id, t)).length;
    if (mine >= s.bookingMax!) throw conflict(`Customer ini sudah punya ${mine} booking aktif (maksimal ${s.bookingMax}). Selesaikan atau batalkan dulu.`);
    const cal = calendarOf(raw), cfg = { ...planConfig(raw), down: await maintDown(db, t, cal) };
    const ready = readyFor(await activeJobs(db), t, cfg, service, meter);
    const day = localDay(t, cal), pre = `BK-${day.slice(2, 4)}${day.slice(5, 7)}${day.slice(8, 10)}-`;
    const last = await db.prepare('SELECT bk_no FROM bookings WHERE bk_no LIKE ? ORDER BY bk_no DESC LIMIT 1').bind(pre + '%').first<{ bk_no: string }>();
    const no = pre + String((last ? Number(last.bk_no.slice(pre.length)) || 0 : 0) + 1).padStart(2, '0');
    const expires = t + s.bookingMin! * 60000;
    await db.prepare(`INSERT INTO bookings (bk_no, customer_id, customer_code, customer_name, service, meter, note, status, created_by, created_at, expires_at)
      VALUES (?,?,?,?,?,?,?, 'aktif', ?,?,?)`).bind(no, cust.id, cust.code, cust.name, service, meter, note, u.code, t, expires).run();
    await audit(db, u.id, 'booking_created', 'booking', no, { customer: cust.code, service, meter });
    return { ok: true, no, expires, ready };
  });
  return c.json(out, 201);
});

bookingRoutes.post('/:id/:action{cancel|link}', async (c) => {
  const u = await guard(c);
  const id = intParam(c, 'id');
  const action = c.req.param('action');
  const b = await readJson(c);
  const out = await c.env.DB.tx(async (db) => {
    const t = now();
    await sweep(db, t);
    const [r] = await bookingRows(db, 'WHERE id = ? FOR UPDATE', id);
    if (!r) throw notFound('Booking tidak ditemukan');
    if (u.role === 'customer' && r.customer_id !== (await customerOf(db, u))?.id) throw notFound('Booking tidak ditemukan');
    if (r.status !== 'aktif') throw conflict(`Booking ${r.bk_no} sudah ${r.status === 'order' ? 'jadi order ' + (r as any).order_no : r.status}`);
    if (action === 'cancel') {
      await db.prepare("UPDATE bookings SET status = 'batal', closed_by = ?, closed_at = ? WHERE id = ?").bind(u.code, t, id).run();
      await audit(db, u.id, 'booking_cancelled', 'booking', r.bk_no);
      return { ok: true };
    }
    // link: CS/SPV menautkan booking ke order yang sudah dibuat (Input Order atau nota Moka).
    if (u.role === 'customer') throw forbidden();
    const orderNo = reqStr(b, 'order_no', 40);
    const o = await db.prepare('SELECT id, order_no, service, status, created_at, slot_at FROM orders WHERE order_no = ?').bind(orderNo).first<any>();
    if (!o) throw notFound(`Order ${orderNo} tidak ditemukan`);
    if (o.service !== r.service) throw bad('Layanan order berbeda dengan booking');
    if (o.status === 'selesai' || o.status === 'ditolak') throw conflict('Order ini sudah ' + o.status);
    if (await db.prepare('SELECT 1 FROM bookings WHERE order_no = ?').bind(orderNo).first()) throw conflict('Order ini sudah ditautkan ke booking lain');
    await link(db, r, o, u.code, t);
    await audit(db, u.id, 'booking_linked', 'booking', r.bk_no, { order: orderNo });
    return { ok: true, order: orderNo };
  });
  return c.json(out);
});
