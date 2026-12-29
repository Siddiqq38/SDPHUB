// Cek kapasitas sebelum menerima order, loss sales karena penuh, dan lembur.
import { Hono } from 'hono';
import {
  allow, audit, authn, bad, calendarOf, conflict, loadSettings, now, numericSettings, optStr, overtimeOf, readJson, reqStr, oneOf, rule, type AppEnv,
} from '../core.ts';
import type { Db } from '../db.ts';
import { DEADLINE_RE, ROLES, buildItems, filesOf, filmMeter, meterOf, printMeter, totalOf } from '../domain.ts';
import { localDay } from '../lib/calendar.ts';
import { candidates, freeOf } from '../lib/materials.ts';
import { materialPlan } from './inventory.ts';
import { maintDown } from './maintenance.ts';
import { boardRange, deadlineTime, dtfModeSaved, readyFor, showTime, slaDue, suggestDeadline, suggestShifts, type Job, type PlanConfig } from '../lib/capacity.ts';

export function planConfig(raw: Record<string, string>): PlanConfig {
  const s = numericSettings(raw);
  return {
    cal: calendarOf(raw),
    norms: { dtf: s.normDtf ?? null, subp: s.normSubPrint ?? null, cal: s.normPress ?? null },
    pct: s.capPct!, holdMin: s.holdMin!, finDtf: s.finDtf!, cureDtf: s.cureDtf ?? 0, finSub: s.finSub!, dtfHist: dtfModeSaved(raw)?.hist ?? [],
  };
}

/** Order yang memakai kapasitas (aktif) dan yang selesai cetak sejak `since` (bawaan 24 jam terakhir). `meter` = panjang film termasuk margin bila ada. */
export async function activeJobs(db: Db, since = now() - 864e5): Promise<Job[]> {
  const rows = await db.prepare(
    `SELECT o.id, o.order_no, o.service, o.status, o.stage, COALESCE(o.film_m, o.meter) AS meter, o.rework_m, o.priority, o.approved_at, o.started_at, o.created_at, o.finished_at, o.total, o.fabric_sku,
       o.deadline, o.customer_name, o.slot_at,
       (SELECT COALESCE(SUM(p.amount), 0) FROM payments p WHERE p.order_id = o.id) AS paid_sum
     FROM orders o WHERE o.status IN ('cek','revisi','bayar','antrian','produksi','curing') OR o.finished_at >= ? ORDER BY o.id`,
  ).bind(since).all<any>();
  return rows.results.map((r) => ({ ...r, paid: Number(r.paid_sum) >= r.total }));
}

/** Bandingkan waktu selesai order baru dengan deadline (atau SLA standar bila kosong). */
export async function evaluate(db: Db, raw: Record<string, string>, service: 'dtf' | 'sub', meter: number, deadline: string | null) {
  const t = now();
  const cfg = { ...planConfig(raw), down: await maintDown(db, t, calendarOf(raw)) };
  const ready = readyFor(await activeJobs(db), t, cfg, service, meter);
  const target = deadline ? deadlineTime(deadline, cfg.cal) : slaDue(t, cfg.cal);
  const fits = ready === null || ready <= target;
  return {
    ready, target, fits, byDeadline: !!deadline,
    suggest: ready === null ? null : suggestDeadline(ready, cfg.cal),
    message: fits ? '' : `Kapasitas tidak cukup untuk ${deadline ? 'deadline' : 'SLA standar'} ${showTime(target, cfg.cal)}. Paling cepat selesai ${showTime(ready!, cfg.cal)}.`,
  };
}

async function quote(db: Db, b: Record<string, any>) {
  const service = oneOf(b, 'service', ['dtfr', 'dtfm', 'sub'] as const);
  const deadline = optStr(b, 'deadline', 16);
  if (deadline && !DEADLINE_RE.test(deadline)) throw bad('Format deadline tidak valid');
  const raw = await loadSettings(db);
  const items = rule(() => buildItems({ service, qty: b.qty, meter: b.meter, width: b.width }, numericSettings(raw)));
  const meter = meterOf(items);
  const files = rule(() => filesOf(service, items, b.files));
  const auto = filmMeter(service === 'sub' ? 'sub' : 'dtf', meter, files, numericSettings(raw));
  const film = rule(() => printMeter(service === 'sub' ? 'sub' : 'dtf', meter, auto, b.print_m));
  return { raw, meter, files, film, auto, total: totalOf(items), deadline, result: await evaluate(db, raw, service === 'sub' ? 'sub' : 'dtf', film, deadline), service };
}

export const capacityRoutes = new Hono<AppEnv>();
capacityRoutes.use('*', authn);

capacityRoutes.post('/check', async (c) => {
  await allow(c, ['cs', 'store'], 'input');
  const body = await readJson(c);
  const q = await quote(c.env.DB, body);
  // Peringatan bahan: sisa di rak yang belum terbooking order lain.
  const plan = await materialPlan(c.env.DB);
  const stages = q.service === 'sub' ? (['subp', 'cal'] as const) : (['dtf'] as const);
  const fabric = typeof body.fabric_sku === 'string' ? body.fabric_sku : null;
  const materials = stages.map((stage) => {
    const codes = candidates(plan.skus, stage, fabric);
    return { stage, need: q.film, free: freeOf(codes, plan.lots, plan.booked) };
  });
  return c.json({ meter: q.meter, files: q.files, film: q.film, filmAuto: q.auto, total: q.total, ...q.result, materials });
});

// Papan kapasitas untuk tanggal berapa pun (riwayat hari lalu dan jadwal ke depan), termasuk hari libur.
capacityRoutes.get('/board/:from/:count', async (c) => {
  await allow(c, [...ROLES], 'papan');
  const from = c.req.param('from'), count = Number(c.req.param('count'));
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(from) || Number.isNaN(Date.parse(from + 'T00:00:00Z'))) throw bad('Tanggal tidak valid');
  if (!Number.isInteger(count) || count < 1 || count > 62) throw bad('Jumlah hari 1 sampai 62');
  const db = c.env.DB, raw = await loadSettings(db), cal = calendarOf(raw), t = now();
  const start = Date.parse(from + 'T00:00:00Z') - cal.offsetMin * 60000;
  const cfg = { ...planConfig(raw), down: await maintDown(db, t, cal, Math.min(start, t - 3 * 864e5)) };
  return c.json({ rows: boardRange(await activeJobs(db, Math.min(start, t - 864e5)), t, cfg, from, count) });
});

// Customer batal karena jadwal penuh: dicatat sebagai loss sales tanpa membuat order.
capacityRoutes.post('/loss', async (c) => {
  await allow(c, ['cs', 'store'], 'input');
  const b = await readJson(c);
  const name = reqStr(b, 'name', 150);
  const u = c.get('user');
  await c.env.DB.tx(async (db) => {
    const q = await quote(db, b);
    if (q.result.fits) throw bad('Kapasitas masih tersedia; loss sales kapasitas hanya dicatat bila penuh');
    const cal = calendarOf(q.raw);
    const reason = `Kapasitas penuh: ${name}, ${q.meter} m, target ${showTime(q.result.target, cal)}, tersedia ${showTime(q.result.ready!, cal)}`;
    await db.prepare("INSERT INTO logs (order_no, type, reason, value, counted, by_user, at) VALUES ('-', 'Loss Sales', ?, ?, 1, ?, ?)").bind(reason, q.total, u.code, now()).run();
    await audit(db, u.id, 'capacity_loss', 'log', undefined, { meter: q.meter, total: q.total });
  });
  return c.json({ ok: true }, 201);
});

// Lembur: SPV menambah jam kerja pada satu tanggal, sehingga kapasitasnya bertambah.
capacityRoutes.post('/overtime', async (c) => {
  await allow(c, ['spv'], 'produksi');
  const b = await readJson(c);
  const day = reqStr(b, 'day', 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day + 'T00:00:00Z'))) throw bad('Tanggal tidak valid');
  const u = c.get('user');
  await c.env.DB.tx(async (db) => {
    const raw = await loadSettings(db);
    const today = localDay(now(), calendarOf(raw));
    let list = overtimeOf(raw).filter((o) => o.day >= today);
    if (b.remove === true) list = list.filter((o) => o.day !== day);
    else {
      const start = reqStr(b, 'start', 5), end = reqStr(b, 'end', 5), reason = reqStr(b, 'reason', 200);
      const time = /^([01]\d|2[0-3]):[0-5]\d$/;
      if (!time.test(start) || !time.test(end) || start >= end) throw bad('Jam lembur tidak valid');
      if (day < today) throw bad('Tanggal lembur sudah lewat');
      list.push({ day, start, end, reason, by: u.code });
      if (list.length > 60) throw bad('Terlalu banyak jadwal lembur');
    }
    await db.prepare('INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').bind('overtime', JSON.stringify(list)).run();
    await audit(db, u.id, b.remove === true ? 'overtime_removed' : 'overtime_added', 'settings', day, b);
  });
  return c.json({ ok: true });
});

// Geser slot: CS menyetujui usulan sistem; SPV mendapat catatan untuk dimintai pertanggungjawaban.
capacityRoutes.post('/shift', async (c) => {
  await allow(c, ['cs', 'spv'], 'papan');
  const b = await readJson(c);
  const id = Number(b.order_id), before = Number(b.before_id);
  if (!Number.isInteger(id) || !Number.isInteger(before)) throw bad('Usulan tidak valid');
  const u = c.get('user');
  await c.env.DB.tx(async (db) => {
    const raw = await loadSettings(db), cfg = { ...planConfig(raw), down: await maintDown(db, now(), calendarOf(raw)) };
    const jobs = await activeJobs(db);
    const hit = suggestShifts(jobs, now(), cfg, 50).find((s) => s.id === id && s.before === before);
    if (!hit) throw conflict('Usulan sudah tidak berlaku. Muat ulang papan kapasitas.');
    const K = jobs.find((j) => j.id === before)!;
    await db.prepare('UPDATE orders SET slot_at = ? WHERE id = ?').bind((K.slot_at ?? K.created_at) - 1, id).run();
    const cal = cfg.cal;
    const reason = `${hit.order_no} (${hit.meter} m, batas ${showTime(hit.due, cal)}) dimajukan di depan ${hit.moved.map((m) => `${m.order_no} (${m.meter} m, batas ${showTime(m.due, cal)})`).join(', ')}. Selesai ${showTime(hit.finish_now, cal)} menjadi ${showTime(hit.finish_after, cal)}`;
    await db.prepare("INSERT INTO logs (order_no, type, reason, value, counted, by_user, at) VALUES (?, 'Geser Slot', ?, NULL, 0, ?, ?)").bind(hit.order_no, reason, u.code, now()).run();
    await audit(db, u.id, 'slot_shifted', 'order', id, { before });
  });
  return c.json({ ok: true });
});
