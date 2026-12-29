// Maintenance mesin (downtime): operator menandai mesin berhenti (nozzle, print bergaris, ganti tinta, ...),
// jadwal antrian bergeser selama perbaikan, PET film untuk cek/test print terpotong sebagai internal usage,
// cetakan gagal tercatat sebagai reject, dan durasinya masuk Report. Versi Apps Script-nya (maintenance_) di apps-script/Code.gs harus sama.
import { Hono } from 'hono';
import { allow, audit, authn, bad, calendarOf, conflict, loadSettings, notFound, now, oneOf, optStr, readJson, reqStr, type AppEnv } from '../core.ts';
import type { Db } from '../db.ts';
import { effectiveSeconds, localDay, type CalendarConfig } from '../lib/calendar.ts';
import { downWindows, expectedEnd, MACHINE_LIST, type MaintRow, type Machine } from '../lib/capacity.ts';
import { cmOf, loadedRoll } from './film.ts';
import { consume } from './inventory.ts';

export const MT_CAUSES = ['Nozzle tersumbat / cek nozzle', 'Hasil print bergaris', 'Ganti / isi tinta', 'Head cleaning', 'Film / kertas macet', 'Heater / curing bermasalah', 'Kalibrasi / setting mesin', 'Listrik / komputer / RIP', 'Servis rutin', 'Lainnya'] as const;
/** Ledger PET film yang dipakai untuk cek nozzle / test print selama perbaikan (kelompok internal usage). */
export const MT_FILM = 'Test maintenance';
const MAX_EST_MIN = 3 * 24 * 60;

const estOf = (v: unknown) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 5 || n > MAX_EST_MIN) throw bad('Perkiraan lama perbaikan diisi menit, 5 sampai 4320');
  return n;
};

/** Maintenance untuk layar: yang masih berjalan (dengan perkiraan selesai) dan 30 terakhir. */
export async function maintState(db: Db, cal: CalendarConfig) {
  const rows = (await db.prepare('SELECT * FROM maintenance WHERE ended_at IS NULL OR id IN (SELECT id FROM maintenance ORDER BY id DESC LIMIT 30) ORDER BY id').all<any>()).results;
  const t = now();
  return rows.map((r) => view(r, t, cal));
}
const view = (r: any, t: number, cal: CalendarConfig) => ({
  id: Number(r.id), no: r.mt_no, machine: r.machine, cause: r.cause, note: r.note ?? '', estMin: Number(r.est_min), by: r.started_by, start: Number(r.started_at),
  end: r.ended_at == null ? null : Number(r.ended_at), expect: r.ended_at == null ? expectedEnd(r, t, cal) : null, endBy: r.ended_by ?? null, action: r.action ?? '',
  filmCm: r.film_cm == null ? null : Number(r.film_cm), rejectCm: r.reject_cm == null ? null : Number(r.reject_cm), order: r.order_no ?? null,
});

/** Jendela downtime untuk perencanaan kapasitas. */
export async function maintDown(db: Db, t: number, cal: CalendarConfig, since = t - 3 * 864e5) {
  const rows = (await db.prepare('SELECT machine, started_at, ended_at, est_min FROM maintenance WHERE ended_at IS NULL OR ended_at >= ?').bind(since).all<MaintRow>()).results;
  return downWindows(rows.map((r) => ({ machine: r.machine, started_at: Number(r.started_at), ended_at: r.ended_at == null ? null : Number(r.ended_at), est_min: Number(r.est_min) })), t, cal, since);
}

/** Maintenance yang sedang berjalan di mesin ini, atau null. */
export async function openMaint(db: Db, machine: string) {
  return db.prepare('SELECT * FROM maintenance WHERE machine = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1').bind(machine).first<any>();
}

export const maintenanceRoutes = new Hono<AppEnv>();
maintenanceRoutes.use('*', authn);

maintenanceRoutes.post('/start', async (c) => {
  await allow(c, ['op', 'spv'], 'produksi');
  const b = await readJson(c);
  const machine = oneOf(b, 'machine', MACHINE_LIST as readonly Machine[]);
  const cause = oneOf(b, 'cause', MT_CAUSES);
  const note = optStr(b, 'note', 300);
  if (cause === 'Lainnya' && !note) throw bad('Isi keterangan untuk penyebab Lainnya');
  const est = estOf(b.est_min);
  const u = c.get('user');
  const out = await c.env.DB.tx(async (db) => {
    await db.prepare('SELECT pg_advisory_xact_lock(7313)').run(); // satu nomor MT dan satu maintenance per mesin pada satu waktu
    const open = await openMaint(db, machine);
    if (open) throw conflict(`Mesin ini sudah dalam maintenance (${open.mt_no}). Selesaikan dulu.`);
    const t = now(), cal = calendarOf(await loadSettings(db)), day = localDay(t, cal);
    const pre = `MT-${day.slice(2, 4)}${day.slice(5, 7)}${day.slice(8, 10)}-`;
    const seen = (await db.prepare('SELECT mt_no FROM maintenance WHERE mt_no LIKE ?').bind(pre + '%').all<any>()).results;
    const no = pre + String(seen.reduce((a, x) => Math.max(a, Number(String(x.mt_no).slice(pre.length)) || 0), 0) + 1).padStart(2, '0');
    const row = await db.prepare('INSERT INTO maintenance (mt_no, machine, cause, note, est_min, started_by, started_at) VALUES (?,?,?,?,?,?,?) RETURNING *').bind(no, machine, cause, note, est, u.code, t).first<any>();
    await audit(db, u.id, 'maintenance_start', 'maintenance', no, { machine, cause, est });
    return { ok: true, no, expect: expectedEnd(row, t, cal) };
  });
  return c.json(out, 201);
});

// Ubah perkiraan lama perbaikan (mis. ternyata perlu ganti part).
maintenanceRoutes.post('/extend', async (c) => {
  await allow(c, ['op', 'spv'], 'produksi');
  const b = await readJson(c);
  const id = Number(b.id), est = estOf(b.est_min);
  const u = c.get('user');
  const out = await c.env.DB.tx(async (db) => {
    const r = await db.prepare('SELECT * FROM maintenance WHERE id = ? FOR UPDATE').bind(id).first<any>();
    if (!r) throw notFound('Maintenance tidak ditemukan');
    if (r.ended_at != null) throw conflict('Maintenance ini sudah selesai');
    await db.prepare('UPDATE maintenance SET est_min = ? WHERE id = ?').bind(est, id).run();
    await audit(db, u.id, 'maintenance_extend', 'maintenance', r.mt_no, { est });
    const cal = calendarOf(await loadSettings(db));
    return { ok: true, no: r.mt_no, expect: expectedEnd({ ...r, est_min: est }, now(), cal) };
  });
  return c.json(out);
});

// Selesai: catat tindakan, PET film untuk cek/test print (internal usage), dan cetakan gagal (reject) dari roll terpasang.
maintenanceRoutes.post('/end', async (c) => {
  await allow(c, ['op', 'spv'], 'produksi');
  const b = await readJson(c);
  const id = Number(b.id);
  const action = reqStr(b, 'action', 300);
  const filmCm = b.film_cm == null || b.film_cm === 0 ? 0 : cmOf(b.film_cm, 'PET film cek / test print');
  const rejectCm = b.reject_cm == null || b.reject_cm === 0 ? 0 : cmOf(b.reject_cm, 'Cetakan gagal');
  const orderNo = optStr(b, 'order_no', 40);
  const u = c.get('user');
  const out = await c.env.DB.tx(async (db) => {
    const r = await db.prepare('SELECT * FROM maintenance WHERE id = ? FOR UPDATE').bind(id).first<any>();
    if (!r) throw notFound('Maintenance tidak ditemukan');
    if (r.ended_at != null) throw conflict('Maintenance ini sudah selesai');
    if ((filmCm || rejectCm) && r.machine !== 'dtf') throw bad('Potongan PET film hanya untuk mesin DTF');
    let customer = 'Internal';
    if (orderNo) {
      const o = await db.prepare('SELECT service, customer_name FROM orders WHERE order_no = ?').bind(orderNo).first<any>();
      if (!o || o.service !== 'dtf') throw bad('Nomor order DTF tidak ditemukan');
      customer = o.customer_name;
    }
    let left: number | null = null, lot: string | null = null;
    if (filmCm || rejectCm) {
      const roll = await loadedRoll(db, true);
      if (!roll) throw conflict('Belum ada roll PET film terpasang di mesin DTF. Kosongkan cm PET film atau lakukan loading dulu.');
      const why = `${r.mt_no}: ${r.cause}`;
      lot = roll.lot.lot_code;
      if (filmCm) left = await consume(db, roll.lot, [{ label: MT_FILM, qty: round3(filmCm / 100) }], r.mt_no, why, u.code, null);
      if (rejectCm) {
        const fresh = await db.prepare('SELECT * FROM lots WHERE id = ?').bind(roll.lot.id).first<any>();
        left = await consume(db, fresh, [{ label: 'Reject', qty: round3(rejectCm / 100) }], orderNo ?? r.mt_no, `${why} · Customer: ${customer}`, u.code, null);
        const reason = `Reject ${round3(rejectCm / 100)} m (${rejectCm} cm) karena maintenance ${why} · Customer: ${customer}`;
        await db.prepare("INSERT INTO logs (order_no, type, reason, value, counted, by_user, at) VALUES (?, 'Reject', ?, NULL, 0, ?, ?)").bind(orderNo ?? '-', reason.slice(0, 500), u.code, now()).run();
      }
    }
    const t = now();
    await db.prepare('UPDATE maintenance SET ended_at = ?, ended_by = ?, action = ?, film_cm = ?, reject_cm = ?, order_no = ? WHERE id = ?')
      .bind(t, u.code, action, filmCm || null, rejectCm || null, orderNo, id).run();
    await audit(db, u.id, 'maintenance_end', 'maintenance', r.mt_no, { filmCm, rejectCm });
    return { ok: true, no: r.mt_no, minutes: Math.round((t - Number(r.started_at)) / 60000), lot, left };
  });
  return c.json(out);
});

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Baris Report: maintenance yang bersinggungan dengan rentang [from, to).
 * minutes = lama berhenti (jam dinding) di dalam rentang; lost = menit jam produksi efektif yang hilang di dalam rentang.
 */
export function maintReport(rows: any[], from: number, to: number, t: number, cal: CalendarConfig) {
  return rows.filter((r) => Number(r.started_at) < to && (r.ended_at == null || Number(r.ended_at) >= from)).map((r) => {
    const s = Math.max(Number(r.started_at), from), e = Math.min(r.ended_at == null ? t : Number(r.ended_at), to);
    return {
      no: r.mt_no, day: localDay(Number(r.started_at), cal), machine: r.machine, cause: r.cause, note: r.note ?? '', action: r.action ?? '', start: Number(r.started_at), end: r.ended_at == null ? null : Number(r.ended_at),
      minutes: Math.max(0, Math.round((e - s) / 60000)), lost: Math.round(effectiveSeconds(s, e, cal) / 60), filmCm: Number(r.film_cm) || 0, rejectCm: Number(r.reject_cm) || 0, by: r.started_by, endBy: r.ended_by ?? null, order: r.order_no ?? null,
    };
  });
}
