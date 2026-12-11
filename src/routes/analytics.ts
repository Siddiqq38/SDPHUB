// Panel Analysis: rekap dihitung dari seluruh data, bukan hanya yang dimuat layar.
import { Hono } from 'hono';
import { allow, audit, authn, bad, loadSettings, now, oneOf, optStr, readJson, reqStr, type AppEnv } from '../core.ts';
import { buckets, KPI_DEFS, kpiConfig, ranges, report, type Data, type Period } from '../lib/analytics.ts';
import { localDay } from '../lib/calendar.ts';
import { PACKAGE_SKUS } from '../lib/materials.ts';
import { planConfig } from './capacity.ts';

export const analyticsRoutes = new Hono<AppEnv>();
analyticsRoutes.use('*', authn);

analyticsRoutes.post('/', async (c) => {
  await allow(c, ['manager', 'spv', 'fat'], 'analysis');
  const b = await readJson(c);
  const period = oneOf(b, 'period', ['day', 'week', 'month', 'year'] as const) as Period;
  const date = reqStr(b, 'date', 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00Z'))) throw bad('Tanggal tidak valid');
  const db = c.env.DB;
  const raw = await loadSettings(db);
  const cfg = planConfig(raw);
  const since = Math.min(ranges(period, date, cfg.cal).previous.from, buckets(period, date, cfg.cal)[0].from);
  const all = async <T>(sql: string, ...args: unknown[]) => (await db.prepare(sql).bind(...args).all<T>()).results;
  const ready = (await all<{ entity_id: string; at: number }>("SELECT entity_id, at FROM audit_log WHERE action IN ('packed','pack') AND at >= ?", since)).map((r) => ({ id: Number(r.entity_id), at: r.at }));
  // Order DTF Pro tidak lewat tombol kemas di SDPHUB: siap = selesai di DTF Pro.
  ready.push(...(await all<{ id: number; finished_at: number }>("SELECT id, finished_at FROM orders WHERE source = 'DTF Pro' AND finished_at >= ?", since)).map((o) => ({ id: o.id, at: o.finished_at })));
  const start = localDay(ranges(period, date, cfg.cal).current.from, cfg.cal);
  const data: Data = {
    orders: await all(
      `SELECT id, service, type, source, status, stage, customer_name, meter, total, deadline, created_at, approved_at, started_at, finished_at FROM orders
       WHERE created_at >= ? OR finished_at >= ? OR id IN (SELECT entity_id::bigint FROM audit_log WHERE action IN ('packed','pack') AND at >= ?) ORDER BY id`, since, since, since),
    payments: await all('SELECT amount, at FROM payments WHERE at >= ?', since),
    logs: await all('SELECT type, reason, value, counted, at FROM logs WHERE at >= ? ORDER BY id', since),
    ledger: await all('SELECT sku_code, type, qty, at, note FROM stock_ledger WHERE at >= ? ORDER BY id', since),
    filmSkus: (await all<{ code: string }>("SELECT code FROM skus WHERE kind = 'rm' AND machine = 'dtf' AND unit = 'meter' ORDER BY code")).map((k) => k.code),
    meterSkus: (await all<{ code: string }>("SELECT code FROM skus WHERE kind = 'rm' AND unit = 'meter' ORDER BY code")).map((k) => k.code).filter((k) => !PACKAGE_SKUS.includes(k)),
    ready,
    firstOrderAt: (await all<{ t: number | null }>('SELECT MIN(created_at) AS t FROM orders'))[0].t,
    cycle: (await all<{ at: number; system: number; counted: number }>(
      `SELECT c.closed_at AS at, l.system_qty AS system, l.counted_qty AS counted FROM cycle_lines l JOIN cycle_counts c ON c.cc_no = l.cc_no
       WHERE c.status = 'diposting' AND c.closed_at >= ? AND l.counted_qty IS NOT NULL AND l.system_qty IS NOT NULL`, since)),
    notes: await all('SELECT kpi, note, by_user AS by, at FROM kpi_notes WHERE period = ? AND start = ? ORDER BY id', period, start),
    kpi: kpiConfig(raw.kpi),
  };
  c.header('Cache-Control', 'private, no-store');
  return c.json(report(data, period, date, now(), cfg));
});

// Catatan penyebab / tindak lanjut satu KPI pada satu periode. Catatan terbaru yang dipakai; kosong = hapus catatan.
analyticsRoutes.post('/note', async (c) => {
  await allow(c, ['manager', 'spv', 'fat'], 'analysis');
  const b = await readJson(c);
  const period = oneOf(b, 'period', ['day', 'week', 'month', 'year'] as const) as Period;
  const date = reqStr(b, 'date', 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00Z'))) throw bad('Tanggal tidak valid');
  const kpi = oneOf(b, 'kpi', KPI_DEFS.map((d) => d.key) as [string, ...string[]]);
  const note = optStr(b, 'note', 500) ?? '';
  const db = c.env.DB;
  const cfg = planConfig(await loadSettings(db));
  const start = localDay(ranges(period, date, cfg.cal).current.from, cfg.cal);
  const u = c.get('user');
  await db.prepare('INSERT INTO kpi_notes (period, start, kpi, note, by_user, at) VALUES (?,?,?,?,?,?)').bind(period, start, kpi, note, u.code, now()).run();
  await audit(db, u.id, 'kpi_note', 'kpi', kpi, { period, start });
  return c.json({ ok: true }, 201);
});
