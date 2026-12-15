// Report: satu tempat untuk "apa yang terjadi" pada rentang tanggal. Data mentah per order, pembayaran,
// reject, pemakaian bahan, dan loss sales; layar yang memfilter (toko, layanan) dan menggambar grafik.
// Versi Apps Script-nya (report_) di apps-script/Code.gs harus sama.
import { Hono } from 'hono';
import { allow, authn, bad, calendarOf, loadSettings, readJson, reqStr, type AppEnv } from '../core.ts';
import { localDay } from '../lib/calendar.ts';
import { maintReport } from './maintenance.ts';

export const REPORT_MAX_DAYS = 92;
export const reportRoutes = new Hono<AppEnv>();
reportRoutes.use('*', authn);

const meterOf = (reason: string) => Number(/([0-9]+(?:\.[0-9]+)?) m /.exec(reason)?.[1] ?? 0);

reportRoutes.post('/', async (c) => {
  await allow(c, ['manager', 'spv', 'fat'], 'laporan');
  const b = await readJson(c);
  const day = (k: string) => {
    const d = reqStr(b, k, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d + 'T00:00:00Z'))) throw bad('Tanggal tidak valid');
    return d;
  };
  const first = day('from'), last = day('to');
  const length = (Date.parse(last + 'T00:00:00Z') - Date.parse(first + 'T00:00:00Z')) / 864e5 + 1;
  if (length < 1 || length > REPORT_MAX_DAYS) throw bad(`Rentang tanggal 1 sampai ${REPORT_MAX_DAYS} hari, tanggal akhir tidak boleh sebelum tanggal awal`);
  const db = c.env.DB;
  const cal = calendarOf(await loadSettings(db));
  const from = Date.parse(first + 'T00:00:00Z') - cal.offsetMin * 60000, to = from + length * 864e5;
  const all = async <T>(sql: string, ...args: unknown[]) => (await db.prepare(sql).bind(...args).all<T>()).results;
  const orders = await all<any>(
    `SELECT id, order_no, created_at, started_at, finished_at, status, service, type, source, store, customer_name, meter, total FROM orders
     WHERE (created_at >= ? AND created_at < ?) OR (finished_at >= ? AND finished_at < ?) ORDER BY created_at, id`, from, to, from, to);
  const pays = await all<any>(
    `SELECT p.amount, p.at, o.order_no, o.service, o.store, o.source FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.at >= ? AND p.at < ? ORDER BY p.at, p.id`, from, to);
  const paidBy = await all<{ order_id: number; paid: number }>(
    `SELECT order_id, SUM(amount) AS paid FROM payments WHERE order_id IN (SELECT id FROM orders WHERE (created_at >= ? AND created_at < ?) OR (finished_at >= ? AND finished_at < ?)) GROUP BY order_id`, from, to, from, to);
  const paid = new Map(paidBy.map((p) => [Number(p.order_id), Number(p.paid)]));
  const byNo = new Map(orders.map((o) => [o.order_no, o]));
  const logs = await all<any>('SELECT order_no, type, reason, value, counted, at FROM logs WHERE at >= ? AND at < ? ORDER BY at, id', from, to);
  const usage = await all<any>(
    `SELECT l.sku_code, s.name, s.unit, s.machine, l.type, l.qty, l.at FROM stock_ledger l JOIN skus s ON s.code = l.sku_code
     WHERE l.at >= ? AND l.at < ? AND s.kind = 'rm' AND l.type NOT IN ('Cycle Count', 'Opname', 'Adjustment') AND (l.qty < 0 OR l.type = 'Produksi') ORDER BY l.at, l.id`, from, to);
  // Koreksi stok (Adjustment, Cycle Count, opname): bukan pemakaian, ditampilkan terpisah.
  const adjust = await all<any>(
    `SELECT l.sku_code, s.name, s.unit, s.machine, l.type, l.lot_code, l.qty, l.ref, l.note, l.by_user, l.at FROM stock_ledger l JOIN skus s ON s.code = l.sku_code
     WHERE l.at >= ? AND l.at < ? AND l.type IN ('Cycle Count', 'Opname', 'Adjustment') AND l.qty <> 0 ORDER BY l.at, l.id`, from, to);
  // Maintenance mesin: downtime per mesin dan penyebab.
  const maint = await all<any>('SELECT * FROM maintenance WHERE started_at < ? AND (ended_at IS NULL OR ended_at >= ?) ORDER BY started_at, id', to, from);
  const dayOf = (t: number) => localDay(t, cal);
  c.header('Cache-Control', 'private, no-store');
  return c.json({
    from: first, to: last,
    orders: orders.map((o) => ({
      no: o.order_no, day: dayOf(o.created_at), created: o.created_at, started: o.started_at ?? null, finished: o.finished_at ?? null, doneDay: o.finished_at ? dayOf(o.finished_at) : null,
      status: o.status, service: o.service, type: o.type, source: o.source, store: o.store || '-', customer: o.customer_name, meter: o.meter, total: o.total,
      paid: o.source === 'DTF Pro' ? o.total : paid.get(Number(o.id)) ?? 0,
    })),
    payments: pays.map((p) => ({ day: dayOf(p.at), at: p.at, amount: p.amount, order: p.order_no, service: p.service, store: p.store || '-', source: p.source })),
    rejects: logs.filter((l) => l.type === 'Reject').map((l) => ({ day: dayOf(l.at), at: l.at, order: l.order_no, reason: l.reason, meter: meterOf(l.reason), service: byNo.get(l.order_no)?.service ?? null, store: byNo.get(l.order_no)?.store || '-' })),
    loss: logs.filter((l) => l.type === 'Loss Sales' && l.counted).map((l) => ({ day: dayOf(l.at), at: l.at, order: l.order_no, reason: l.reason, value: l.value ?? 0 })),
    usage: usage.map((u) => ({ day: dayOf(u.at), sku: u.sku_code, name: u.name, unit: u.unit, machine: u.machine, type: u.type, qty: Math.round(-u.qty * 1000) / 1000 })),
    adjust: adjust.map((l) => ({ day: dayOf(l.at), at: l.at, no: l.ref, sku: l.sku_code, name: l.name, unit: l.unit, machine: l.machine, type: l.type, lot: l.lot_code, qty: Math.round(l.qty * 1000) / 1000, note: l.note, by: l.by_user })),
    maintenance: maintReport(maint, from, to, Date.now(), cal),
  });
});
