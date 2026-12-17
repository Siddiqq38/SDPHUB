// Perencanaan kapasitas per mesin. Fungsi murni; versi Apps Script-nya di apps-script/Code.gs harus sama.
import { addWorkSeconds, effectiveSeconds, localDay, type CalendarConfig } from './calendar.ts';

export type Machine = 'dtf' | 'subp' | 'cal';
export const MACHINE_LIST: Machine[] = ['dtf', 'subp', 'cal'];

export interface Job {
  id: number; order_no: string; service: 'dtf' | 'sub'; status: string; stage: Machine; meter: number; rework_m: number | null;
  priority: number; approved_at: number | null; started_at: number | null; created_at: number; finished_at: number | null; paid: boolean; fabric_sku?: string | null;
  deadline?: string | null; customer_name?: string; slot_at?: number | null;
  /** Booking customer (belum jadi order): id negatif, status 'booking'. */
  booking?: boolean; expires_at?: number; customer_id?: number;
}
export interface PlanConfig {
  cal: CalendarConfig;
  norms: Record<Machine, number | null>; // detik per meter
  pct: number;      // persen kapasitas yang boleh dijual
  holdMin: number;  // lama slot ditahan untuk order belum lunas
  finDtf: number;   // menit finishing setelah curing (QC, kemas)
  cureDtf?: number; // menit curing setelah cetak DTF; mesin DTF sudah bebas
  finSub: number;
  /** Maintenance per mesin: waktu mesin tidak mencetak. Yang masih berjalan memakai perkiraan selesai. */
  down?: Partial<Record<Machine, Down[]>>;
}
export interface Down { start: number; end: number; open: boolean }
/** Baris maintenance dari database. */
export interface MaintRow { machine: string; started_at: number; ended_at: number | null; est_min: number | null }
export interface Slot { id: number; order_no: string; machine: Machine; start: number; end: number; meter: number; hold: boolean }

const DAY = 864e5;
const CONFIRMED = ['antrian', 'produksi', 'curing'];
const PENDING = ['cek', 'revisi', 'bayar'];
/** Batas minimal sisa maintenance yang sudah melewati perkiraannya tetapi belum ditutup. */
export const OVERDUE_MIN = 15;
/** Perkiraan selesai maintenance yang masih berjalan: mulai + perkiraan menit (jam efektif), paling cepat 15 menit dari sekarang. */
export function expectedEnd(r: MaintRow, now: number, cal: CalendarConfig): number {
  const est = addWorkSeconds(r.started_at, Math.max(0, Number(r.est_min) || 0) * 60, cal);
  return Math.max(est, addWorkSeconds(now, OVERDUE_MIN * 60, cal));
}
/** Jendela downtime per mesin untuk jadwal: yang berjalan, dan yang selesai dalam 3 hari terakhir (untuk order yang tertahan). */
export function downWindows(rows: MaintRow[], now: number, cal: CalendarConfig): Partial<Record<Machine, Down[]>> {
  const out: Partial<Record<Machine, Down[]>> = {};
  for (const r of rows) {
    if (!MACHINE_LIST.includes(r.machine as Machine)) continue;
    if (r.ended_at != null && r.ended_at < now - 3 * DAY) continue;
    const open = r.ended_at == null;
    (out[r.machine as Machine] ??= []).push({ start: r.started_at, end: open ? expectedEnd(r, now, cal) : r.ended_at!, open });
  }
  return out;
}
/** Akhir maintenance yang sedang berjalan di mesin ini (0 bila tidak ada). */
const openEnd = (cfg: PlanConfig, m: Machine) => Math.max(0, ...(cfg.down?.[m] ?? []).filter((w) => w.open).map((w) => w.end));
/** Detik kerja mesin berhenti karena maintenance sejak `from`. */
const pausedSince = (cfg: PlanConfig, m: Machine, from: number) =>
  (cfg.down?.[m] ?? []).reduce((a, w) => a + (w.end > from ? effectiveSeconds(Math.max(w.start, from), w.end, cfg.cal) : 0), 0);
/** Detik kerja maintenance (yang masih berjalan) di dalam rentang [from, to). */
const downIn = (cfg: PlanConfig, m: Machine, from: number, to: number) =>
  (cfg.down?.[m] ?? []).filter((w) => w.open).reduce((a, w) => a + effectiveSeconds(Math.max(w.start, from), Math.min(w.end, to), cfg.cal), 0);

// ---------- Booking kapasitas oleh customer (Apps Script: bookingJobs_) ----------
/** Id job booking negatif agar tidak bentrok dengan id order (dan probe -1). */
export const BK_ID = 1000000;
export const bkJobId = (id: number) => -(BK_ID + id);
export interface BookingRow { id: number; bk_no: string; customer_id: number; customer_name: string; service: 'dtf' | 'sub'; meter: number; status: string; created_at: number; expires_at: number }
export const bkActive = (r: { status: string; expires_at: number }, now: number) => r.status === 'aktif' && r.expires_at > now;
/** Booking aktif memakai slot seperti order belum lunas, sampai hangus atau ditautkan ke order. */
export function bookingJobs(rows: BookingRow[], now: number): Job[] {
  return rows.filter((r) => bkActive(r, now)).map((r) => ({
    id: bkJobId(r.id), order_no: r.bk_no, service: r.service, status: 'booking', stage: r.service === 'dtf' ? 'dtf' : 'subp', meter: Number(r.meter), rework_m: null, priority: 0,
    approved_at: null, started_at: null, created_at: r.created_at, finished_at: null, paid: false, booking: true, expires_at: r.expires_at, customer_id: r.customer_id,
    customer_name: r.customer_name, deadline: null, slot_at: null,
  }));
}

const chainOf = (service: 'dtf' | 'sub', stage: Machine): Machine[] => (service === 'dtf' ? ['dtf'] : stage === 'cal' ? ['cal'] : ['subp', 'cal']);

/** Titik urut di antrian: waktu nota dibuat, kecuali sudah digeser (slot_at). */
export const slotKey = (j: Job) => j.slot_at ?? j.created_at;
/** Curing setelah selesai cetak (finished_at terisi) tidak memakai mesin: operator boleh mencetak order berikutnya. */
export const curingAfterPrint = (j: { status: string; finished_at?: number | null }) => j.status === 'curing' && !!j.finished_at;
const isRunning = (j: Job) => j.status === 'produksi' || (j.status === 'curing' && !j.finished_at);
/** Urutan jadwal: yang sedang berjalan lebih dulu, lalu prioritas SPV, lalu urutan nota. Order belum lunas tetap memakai slot. */
export function queueOrder(jobs: Job[]): Job[] {
  return jobs.filter((j) => (CONFIRMED.includes(j.status) && !curingAfterPrint(j)) || PENDING.includes(j.status) || j.status === 'booking').sort((a, b) =>
    Number(isRunning(b)) - Number(isRunning(a)) || b.priority - a.priority || slotKey(a) - slotKey(b) || a.id - b.id);
}

/** Susun jadwal: semua order aktif memakai slot menurut urutan antrian. */
export function plan(jobs: Job[], now: number, cfg: PlanConfig) {
  const confirmed = queueOrder(jobs);
  const pending: Job[] = [];
  // Mesin yang sedang maintenance baru bisa mencetak setelah perkiraan selesai.
  const cursor: Record<Machine, number> = { dtf: Math.max(now, openEnd(cfg, 'dtf')), subp: Math.max(now, openEnd(cfg, 'subp')), cal: Math.max(now, openEnd(cfg, 'cal')) };
  const slots: Slot[] = [];
  const last = new Map<number, number>();
  for (const j of [...confirmed, ...pending]) {
    const meter = j.rework_m ?? j.meter;
    let previous = now;
    for (const m of chainOf(j.service, j.stage)) {
      const norm = cfg.norms[m];
      if (!norm) continue;
      const running = isRunning(j) && m === j.stage;
      const start = running ? j.started_at! : addWorkSeconds(Math.max(cursor[m], previous), 0, cfg.cal);
      // Order yang tertahan karena maintenance di tengah cetak: selesainya bergeser sepanjang downtime.
      const end = running ? Math.max(now, openEnd(cfg, m), addWorkSeconds(start, meter * norm + pausedSince(cfg, m, start), cfg.cal)) : addWorkSeconds(start, (meter * norm * 100) / cfg.pct, cfg.cal);
      cursor[m] = Math.max(cursor[m], end);
      previous = end;
      slots.push({ id: j.id, order_no: j.order_no, machine: m, start, end, meter, hold: !j.paid });
    }
    last.set(j.id, previous);
  }
  return { slots, cursor, last };
}

/** Kapan order baru sepanjang `meter` selesai (termasuk finishing). null bila norma belum diatur. */
export function readyFor(jobs: Job[], now: number, cfg: PlanConfig, service: 'dtf' | 'sub', meter: number): number | null {
  const stages = chainOf(service, service === 'dtf' ? 'dtf' : 'subp').filter((m) => cfg.norms[m]);
  if (!stages.length) return null;
  const probe: Job = { id: -1, order_no: '', service, status: 'cek', stage: service === 'dtf' ? 'dtf' : 'subp', meter, rework_m: null, priority: 0, approved_at: null, started_at: null, created_at: now, finished_at: null, paid: true };
  const printed = plan([...jobs, probe], now, cfg).last.get(-1)!;
  return addWorkSeconds(printed, finMin(service, cfg) * 60, cfg.cal);
}

const dayStart = (day: string, cal: CalendarConfig) => Date.parse(day + 'T00:00:00Z') - cal.offsetMin * 60000;

/** Batas SLA standar: lunas sebelum 12.00 selesai hari itu, selebihnya hari kerja berikutnya. */
export function slaDue(now: number, cal: CalendarConfig): number {
  const today = dayStart(localDay(now, cal), cal);
  let from = now - today < 12 * 3600000 ? today : today + DAY;
  for (let i = 0; i < 60; i++, from += DAY) if (effectiveSeconds(from, from + DAY, cal)) return closing(from, cal);
  return from;
}
/** Jam tutup (akhir blok terakhir) pada hari yang dimulai di `start`. */
function closing(start: number, cal: CalendarConfig): number {
  const index = Math.floor((start + cal.offsetMin * 60000) / DAY);
  const blocks = cal.days?.[index] ?? cal.blocks;
  return start + Math.max(...blocks.map((b) => b[1])) * 60000;
}

/** Ringkasan 7 hari kerja: kapasitas jual, terbooking (meter), dan sisa per mesin. */
export function days(jobs: Job[], now: number, cfg: PlanConfig, count = 7) {
  const { slots } = plan(jobs, now, cfg);
  const out: { day: string; machine: Machine; capacity: number; booked: number; done: number; free: number }[] = [];
  const round = (n: number) => Math.round(n * 10) / 10;
  for (const m of MACHINE_LIST) {
    const norm = cfg.norms[m];
    if (!norm) continue;
    const perMeter = (norm * 100) / cfg.pct;
    let start = dayStart(localDay(now, cfg.cal), cfg.cal);
    for (let n = 0, guard = 0; n < count && guard < 60; guard++, start += DAY) {
      const seconds = effectiveSeconds(start, start + DAY, cfg.cal);
      if (!seconds) continue;
      n++;
      const capacity = seconds / perMeter;
      const booked = slots.filter((s) => s.machine === m).reduce((a, s) => a + effectiveSeconds(Math.max(s.start, start), Math.min(s.end, start + DAY), cfg.cal), 0) / perMeter;
      const isToday = start <= now;
      const done = isToday ? jobs.filter((j) => m !== 'subp' && (j.finished_at ?? 0) >= start && (j.service === 'dtf' ? m === 'dtf' : m === 'cal')).reduce((a, j) => a + j.meter, 0) : 0;
      const down = downIn(cfg, m, Math.max(start, now), start + DAY) / perMeter;
      let free = capacity - booked - done - down;
      if (isToday) free = Math.min(free, effectiveSeconds(now, start + DAY, cfg.cal) / perMeter - booked - down);
      out.push({ day: localDay(start + 1, cfg.cal), machine: m, capacity: round(capacity), booked: round(booked), done: round(done), free: round(Math.max(0, free)) });
    }
  }
  return out;
}

/** "YYYY-MM-DD HH:MM" WITA, dibulatkan ke atas per 30 menit setelah jeda 15 menit untuk mengisi form. */
export function suggestDeadline(ready: number, cal: CalendarConfig): string {
  const step = 30 * 60000;
  const t = Math.ceil((ready + 15 * 60000) / step) * step + cal.offsetMin * 60000;
  return new Date(t).toISOString().slice(0, 16).replace('T', ' ');
}
export const deadlineTime = (d: string, cal: CalendarConfig) => Date.parse(`${d.slice(0, 10)}T${d.slice(11) || '23:59'}:00Z`) - cal.offsetMin * 60000;
export const showTime = (ms: number, cal: CalendarConfig) => {
  const s = new Date(ms + cal.offsetMin * 60000).toISOString();
  return `${s.slice(8, 10)}/${s.slice(5, 7)} ${s.slice(11, 16).replace(':', '.')}`;
};

const RUNNING = ['produksi', 'curing'];
/** Menit setelah cetak sampai siap: curing DTF (tidak memakai mesin) + QC dan kemas. */
export const finMin = (service: 'dtf' | 'sub', cfg: PlanConfig) => (service === 'dtf' ? cfg.finDtf + (cfg.cureDtf ?? 0) : cfg.finSub);
/** Batas selesai order: deadline, atau SLA standar dari saat nota dibuat. */
export const dueOf = (j: Job, cal: CalendarConfig) => (j.deadline ? deadlineTime(j.deadline, cal) : slaDue(j.created_at, cal));
const finishOf = (j: Job, last: Map<number, number>, cfg: PlanConfig) => addWorkSeconds(last.get(j.id)!, finMin(j.service, cfg) * 60, cfg.cal);

export interface Suggestion {
  id: number; order_no: string; meter: number; due: number; before: number; before_no: string; finish_now: number; finish_after: number;
  moved: { id: number; order_no: string; meter: number; due: number; finish_now: number; finish_after: number }[];
}
/** Order yang diperkirakan melewati batasnya, beserta usulan memajukannya di depan order belum mulai yang batasnya masih longgar. */
export function suggestShifts(jobs: Job[], now: number, cfg: PlanConfig, limit = 5): Suggestion[] {
  const base = plan(jobs, now, cfg);
  const queue = queueOrder(jobs).filter((j) => !RUNNING.includes(j.status) && base.last.has(j.id));
  const finish0 = new Map(queue.map((j) => [j.id, finishOf(j, base.last, cfg)]));
  // Booking belum punya batas selesai: tidak diusulkan maju dan tidak dihitung dirugikan.
  const late = queue.filter((j) => !j.booking && finish0.get(j.id)! > dueOf(j, cfg.cal)).sort((a, b) => dueOf(a, cfg.cal) - dueOf(b, cfg.cal));
  const out: Suggestion[] = [];
  for (const L of late.slice(0, limit)) {
    const idx = queue.findIndex((j) => j.id === L.id);
    for (let p = idx - 1; p >= 0; p--) {
      const K = queue[p];
      if (K.priority > L.priority) break;
      const trial = jobs.map((j) => (j.id === L.id ? { ...j, slot_at: slotKey(K) - 1 } : j));
      const t = plan(trial, now, cfg);
      const fin = (j: Job) => finishOf(j, t.last, cfg);
      if (fin(L) > dueOf(L, cfg.cal)) continue;
      const harmed = queue.some((j) => j.id !== L.id && !j.booking && finish0.get(j.id)! <= dueOf(j, cfg.cal) && fin(j) > dueOf(j, cfg.cal));
      if (harmed) continue;
      out.push({
        id: L.id, order_no: L.order_no, meter: L.rework_m ?? L.meter, due: dueOf(L, cfg.cal), before: K.id, before_no: K.order_no, finish_now: finish0.get(L.id)!, finish_after: fin(L),
        moved: queue.slice(p, idx).map((j) => ({ id: j.id, order_no: j.order_no, meter: j.rework_m ?? j.meter, due: dueOf(j, cfg.cal), finish_now: finish0.get(j.id)!, finish_after: fin(j) })),
      });
      break;
    }
  }
  return out;
}

export type SegKind = 'done' | 'run' | 'sch' | 'late' | 'free' | 'lost' | 'down' | 'book' | 'busy';
export interface Seg { kind: SegKind; meter: number; order_no?: string; customer?: string; due?: number | null; unpaid?: boolean; start?: number; end?: number; expires?: number; cust?: number; mine?: boolean }
/** Papan kapasitas: per mesin dan hari kerja, kotak berurutan dari yang sudah selesai sampai sisa kosong. */
export function board(jobs: Job[], now: number, cfg: PlanConfig, count = 7) {
  const { slots, last } = plan(jobs, now, cfg);
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const round = (n: number) => Math.round(n * 10) / 10;
  const lateIds = new Set(jobs.filter((j) => !j.booking && !RUNNING.includes(j.status) && last.has(j.id) && finishOf(j, last, cfg) > dueOf(j, cfg.cal)).map((j) => j.id));
  const out: { day: string; machine: Machine; today: boolean; capacity: number; free: number; segs: Seg[] }[] = [];
  for (const m of MACHINE_LIST) {
    const norm = cfg.norms[m];
    if (!norm) continue;
    const perMeter = (norm * 100) / cfg.pct;
    let start = dayStart(localDay(now, cfg.cal), cfg.cal);
    for (let n = 0, guard = 0; n < count && guard < 60; guard++, start += DAY) {
      const seconds = effectiveSeconds(start, start + DAY, cfg.cal);
      if (!seconds) continue;
      n++;
      const capacity = seconds / perMeter;
      const isToday = start <= now;
      const segs: Seg[] = [];
      let doneM = 0;
      let booked = 0;
      const open = addWorkSeconds(start, 0, cfg.cal);
      let lastEnd = open;
      if (isToday) {
        doneM = jobs.filter((j) => m !== 'subp' && (j.finished_at ?? 0) >= start && (j.service === 'dtf' ? m === 'dtf' : m === 'cal')).reduce((a, j) => a + j.meter, 0);
        if (doneM > 0) segs.push({ kind: 'done', meter: round(doneM) });
      }
      // Maintenance yang sedang berjalan memakan jam mesin hari ini (dan hari berikutnya bila perkiraannya panjang).
      const from0 = Math.max(start, now), downM = downIn(cfg, m, from0, start + DAY) / perMeter;
      if (downM >= 0.05) {
        const w = (cfg.down?.[m] ?? []).find((x) => x.open)!;
        segs.push({ kind: 'down', meter: round(downM), start: Math.max(w.start, start), end: Math.min(w.end, start + DAY) });
      }
      for (const sl of slots.filter((x) => x.machine === m && x.end > start && x.start < start + DAY).sort((a, b) => a.start - b.start)) {
        const meter = effectiveSeconds(Math.max(sl.start, start), Math.min(sl.end, start + DAY), cfg.cal) / perMeter;
        if (meter < 0.05) continue;
        const j = byId.get(sl.id)!;
        const kind: SegKind = j.booking ? 'book' : RUNNING.includes(j.status) && j.stage === m ? 'run' : lateIds.has(j.id) ? 'late' : 'sch';
        const from = Math.max(sl.start, start), to = Math.min(sl.end, start + DAY);
        const seg: Seg = { kind, meter: round(meter), order_no: j.order_no, customer: j.customer_name, due: j.booking ? null : dueOf(j, cfg.cal), unpaid: !j.paid && !j.booking, start: from, end: to };
        if (j.booking) Object.assign(seg, { expires: j.expires_at, cust: j.customer_id });
        segs.push(seg);
        booked += meter;
        lastEnd = Math.max(lastEnd, to);
      }
      let free = capacity - doneM - booked - downM;
      let lost = 0;
      if (isToday) {
        const fr = Math.max(0, Math.min(free, effectiveSeconds(now, start + DAY, cfg.cal) / perMeter - booked - downM));
        lost = free - fr;
        free = fr;
      }
      if (free > 0.05) segs.push({ kind: 'free', meter: round(free), start: Math.max(lastEnd, isToday ? now : open), end: closing(start, cfg.cal) });
      if (lost > 0.5) segs.push({ kind: 'lost', meter: round(lost), start: open, end: now });
      out.push({ day: localDay(start + 1, cfg.cal), machine: m, today: isToday, capacity: round(capacity), free: round(Math.max(0, free)), segs });
    }
  }
  return out;
}

export type BoardRow = ReturnType<typeof board>[number];
/** Papan untuk customer: slot order lain hanya "Terisi" tanpa nomor dan nama; booking miliknya tampil lengkap. */
export function bkBoard(rows: BoardRow[], custId: number) {
  return rows.map((row) => ({
    day: row.day, machine: row.machine, today: row.today, capacity: row.capacity, free: row.free,
    segs: row.segs.map((g): Seg => {
      if (g.kind === 'book' && g.cust === custId) return { kind: 'book', mine: true, meter: g.meter, order_no: g.order_no, expires: g.expires, start: g.start, end: g.end };
      if (['run', 'sch', 'late', 'book', 'down'].includes(g.kind)) return { kind: 'busy', meter: g.meter, start: g.start, end: g.end };
      return { kind: g.kind, meter: g.meter, start: g.start, end: g.end };
    }),
  }));
}
