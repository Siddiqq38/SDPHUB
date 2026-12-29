// Perencanaan kapasitas per mesin. Fungsi murni; versi Apps Script-nya di apps-script/Code.gs harus sama.
import { addWorkSeconds, effectiveSeconds, localDay, type CalendarConfig } from './calendar.ts';

export type Machine = 'dtf' | 'subp' | 'cal';
export const MACHINE_LIST: Machine[] = ['dtf', 'subp', 'cal'];

export interface Job {
  id: number; order_no: string; service: 'dtf' | 'sub'; status: string; stage: Machine; meter: number; rework_m: number | null;
  priority: number; approved_at: number | null; started_at: number | null; created_at: number; finished_at: number | null; paid: boolean; fabric_sku?: string | null;
  deadline?: string | null; customer_name?: string; slot_at?: number | null;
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
  /** Riwayat norma DTF per hari, agar kapasitas periode lama tidak ikut berubah saat setting diganti. */
  dtfHist?: DtfHist[];
}
export interface DtfHist { day: string; s: number }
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
export function downWindows(rows: MaintRow[], now: number, cal: CalendarConfig, since = now - 3 * DAY): Partial<Record<Machine, Down[]>> {
  const out: Partial<Record<Machine, Down[]>> = {};
  for (const r of rows) {
    if (!MACHINE_LIST.includes(r.machine as Machine)) continue;
    if (r.ended_at != null && r.ended_at < since) continue;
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

const chainOf = (service: 'dtf' | 'sub', stage: Machine): Machine[] => (service === 'dtf' ? ['dtf'] : stage === 'cal' ? ['cal'] : ['subp', 'cal']);

/** Titik urut di antrian: waktu nota dibuat, kecuali sudah digeser (slot_at). */
export const slotKey = (j: Job) => j.slot_at ?? j.created_at;
/** Curing setelah selesai cetak (finished_at terisi) tidak memakai mesin: operator boleh mencetak order berikutnya. */
export const curingAfterPrint = (j: { status: string; finished_at?: number | null }) => j.status === 'curing' && !!j.finished_at;
const isRunning = (j: Job) => j.status === 'produksi' || (j.status === 'curing' && !j.finished_at);
/** Urutan jadwal: yang sedang berjalan lebih dulu, lalu prioritas SPV, lalu urutan nota. Order belum lunas tetap memakai slot. */
export function queueOrder(jobs: Job[]): Job[] {
  return jobs.filter((j) => (CONFIRMED.includes(j.status) && !curingAfterPrint(j)) || PENDING.includes(j.status)).sort((a, b) =>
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

// ---------- Setting kecepatan DTF harian (Apps Script: dtfMode_, dtfModeSave_, periodCapacity_) ----------
export interface DtfModeSaved { preset: 1 | 2; day: string; by: string; at: number; hist: DtfHist[] }
export function dtfModeSaved(raw: Record<string, string>): DtfModeSaved | null {
  try { const m = JSON.parse(raw.dtf_mode || 'null'); return m && (m.preset === 1 || m.preset === 2) && Array.isArray(m.hist) ? m : null; } catch { return null; }
}
/** Setting yang berlaku. `chosen` = sudah dipilih untuk hari ini; bila belum, pilihan terakhir tetap dipakai. */
export function dtfMode(raw: Record<string, string>, s: Record<string, number | null>, today: string) {
  const m = dtfModeSaved(raw);
  const preset = m ? m.preset : s.normDtf === s.normDtf1 ? 1 : s.normDtf === s.normDtf2 ? 2 : null;
  return { preset, chosen: !!m && m.day === today, day: m?.day ?? null, by: m?.by ?? null, at: m?.at ?? null };
}
/** Simpan pilihan; riwayat hanya bertambah saat kecepatan berubah, satu catatan per hari (pilihan terakhir hari itu). */
export function dtfModeSave(raw: Record<string, string>, s: Record<string, number | null>, today: string, pick: { preset: 1 | 2; day: string; by: string; at: number }): { dtf_mode: string; normDtf: string } {
  const speed = (pick.preset === 1 ? s.normDtf1 : s.normDtf2)!;
  const hist = (dtfModeSaved(raw)?.hist ?? [{ day: '2000-01-01', s: s.normDtf1! }]).filter((x) => x.day < today);
  if (!hist.length || hist[hist.length - 1].s !== speed) hist.push({ day: today, s: speed });
  return { dtf_mode: JSON.stringify({ preset: pick.preset, day: pick.day, by: pick.by, at: pick.at, hist: hist.slice(-400) }), normDtf: String(speed) };
}
/** Kapasitas mesin (meter) sepanjang periode; DTF memakai norma yang berlaku di tiap hari. */
export function periodCapacity(m: Machine, begin: number, end: number, cfg: Pick<PlanConfig, 'cal' | 'norms' | 'dtfHist'>): number | null {
  const norm = cfg.norms[m];
  if (!norm || end <= begin) return null;
  const hist = m === 'dtf' ? cfg.dtfHist ?? [] : [];
  if (!hist.length) return effectiveSeconds(begin, end, cfg.cal) / norm;
  return hist.reduce((a, x, i) => {
    const from = i ? Math.max(begin, dayStart(x.day, cfg.cal)) : begin, to = i + 1 < hist.length ? Math.min(end, dayStart(hist[i + 1].day, cfg.cal)) : end;
    return to > from ? a + effectiveSeconds(from, to, cfg.cal) / x.s : a;
  }, 0);
}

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
      const done = start <= now ? jobs.filter((j) => doneOn(j, m, start)).reduce((a, j) => a + j.meter, 0) : 0;
      const free = freeSeconds(slots, cfg, m, Math.max(start, now), start + DAY) / perMeter;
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
  const late = queue.filter((j) => finish0.get(j.id)! > dueOf(j, cfg.cal)).sort((a, b) => dueOf(a, cfg.cal) - dueOf(b, cfg.cal));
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
      const harmed = queue.some((j) => j.id !== L.id && finish0.get(j.id)! <= dueOf(j, cfg.cal) && fin(j) > dueOf(j, cfg.cal));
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

/** Jeda antar order sampai sekian detik kerja (ganti file, pasang film) masih dihitung bagian dari produksi. */
export const IDLE_GAP = 15 * 60;
/** Order yang selesai dicetak di mesin ini sejak `start`. */
const doneOn = (j: Job, m: Machine, start: number) => m !== 'subp' && (j.finished_at ?? 0) >= start && (j.service === 'dtf' ? m === 'dtf' : m === 'cal');
/** Detik kerja dalam [from, to) yang tertutup salah satu rentang (tumpang tindih dihitung sekali). */
function covered(list: { start: number; end: number }[], from: number, to: number, cal: CalendarConfig): number {
  let cur = from, sec = 0;
  for (const x of [...list].sort((a, b) => a.start - b.start)) {
    const s = Math.max(cur, x.start), e = Math.min(to, x.end);
    if (e > s) { sec += effectiveSeconds(s, e, cal); cur = e; }
  }
  return sec;
}
/** Sisa detik kerja mesin mulai `from`: jam yang sudah lewat hangus, dikurangi jadwal dan maintenance yang berjalan. */
const freeSeconds = (slots: Slot[], cfg: PlanConfig, m: Machine, from: number, to: number) =>
  effectiveSeconds(from, to, cfg.cal) - covered([...slots.filter((s) => s.machine === m), ...(cfg.down?.[m] ?? []).filter((w) => w.open)], from, to, cfg.cal);

/**
 * Jam hari ini yang sudah lewat, berurutan menurut kejadian sebenarnya: cetak (jam mulai dan selesai order, termasuk DTF Pro),
 * maintenance, dan sisanya hangus. Mesin dianggap bekerja hanya bila ada order yang dicetak, bukan karena QC pagi disetujui.
 */
function pastSegs(jobs: Job[], m: Machine, open: number, now: number, perMeter: number, cfg: PlanConfig) {
  // `now` = saat ini, atau akhir hari untuk hari lalu (boardRange).
  type Item = { kind: 'done' | 'run' | 'down'; start: number; end: number; job?: Job };
  const items: Item[] = [];
  for (const j of jobs) {
    if (doneOn(j, m, open) && j.finished_at! <= now) items.push({ kind: 'done', start: j.started_at != null && j.started_at <= j.finished_at! ? j.started_at : j.finished_at!, end: j.finished_at!, job: j });
    // Hari lalu: order yang baru selesai (atau masih dicetak) setelah hari itu berakhir tampil sebagai sedang dicetak.
    else if (doneOn(j, m, open) && j.started_at != null && j.started_at < now) items.push({ kind: 'run', start: j.started_at, end: now, job: j });
    if (isRunning(j) && j.stage === m && j.started_at != null && j.started_at < now) items.push({ kind: 'run', start: j.started_at, end: now, job: j });
  }
  for (const w of cfg.down?.[m] ?? []) if (w.end > open && w.start < now) items.push({ kind: 'down', start: w.start, end: Math.min(w.end, now) });
  items.sort((a, b) => a.start - b.start || a.end - b.end);
  const out: (Seg & { sec: number })[] = [];
  let cursor = open;
  const lost = (to: number) => { const sec = effectiveSeconds(cursor, to, cfg.cal); if (sec >= 60) out.push({ kind: 'lost', meter: 0, sec, start: cursor, end: to }); };
  for (const it of items) {
    const s = Math.max(cursor, it.start), e = Math.max(s, it.end), prev = out[out.length - 1];
    const gap = effectiveSeconds(cursor, s, cfg.cal);
    let sec = effectiveSeconds(s, e, cfg.cal);
    if (gap > IDLE_GAP || !prev) lost(s); else sec += gap;
    const tail = out[out.length - 1];
    if (it.kind === 'done' && tail?.kind === 'done') { tail.sec += sec; tail.end = Math.max(tail.end!, e); tail.count! += 1; tail.printed! += it.job!.meter; tail.jobs!.push(madeOf(it.job!)); }
    else if (it.kind === 'done') out.push({ kind: 'done', meter: 0, sec, start: s, end: e, count: 1, printed: it.job!.meter, jobs: [madeOf(it.job!)] });
    else if (e > s) out.push({ kind: it.kind, meter: 0, sec, start: s, end: e, ...(it.kind === 'run' ? { order_no: it.job!.order_no } : {}) });
    cursor = Math.max(cursor, e);
  }
  lost(now);
  const prints = items.filter((x) => x.kind !== 'down').map((x) => Math.max(open, x.start));
  return { segs: out.map(({ sec, ...x }): Seg => ({ ...x, meter: sec / perMeter })), first: prints.length ? Math.min(...prints) : null };
}

export type SegKind = 'done' | 'run' | 'sch' | 'late' | 'free' | 'lost' | 'down';
export interface Seg { kind: SegKind; meter: number; order_no?: string; customer?: string; due?: number; unpaid?: boolean; start?: number; end?: number; /** kotak selesai: jumlah order dan meter yang benar-benar dicetak */ count?: number; printed?: number; jobs?: Made[] }
/** Rincian order di kotak selesai (muncul saat kursor diarahkan ke kotak). */
export interface Made { no: string; name: string; meter: number; start: number | null; end: number }
const madeOf = (j: Job): Made => ({ no: j.order_no, name: j.customer_name ?? '', meter: Math.round(j.meter * 100) / 100, start: j.started_at != null && j.started_at <= j.finished_at! ? j.started_at : null, end: j.finished_at! });
export interface DayRow {
  day: string; machine: Machine; today: boolean; capacity: number; free: number; first?: number | null; lost?: number; segs: Seg[];
  /** hanya di boardRange: hari lalu, hari libur, dan yang selesai dicetak hari itu */ past?: boolean; closed?: boolean; count?: number; printed?: number;
}
/** Norma DTF yang berlaku pada satu tanggal (riwayat Setting 1/2 di menu QC). */
function normOn(cfg: PlanConfig, m: Machine, day: string): number | null {
  const x = m === 'dtf' ? (cfg.dtfHist ?? []).filter((h) => h.day <= day).pop() : undefined;
  return cfg.norms[m] && x ? x.s : cfg.norms[m];
}
/**
 * Papan untuk tanggal berapa pun, termasuk hari libur: hari lalu dari jam cetak sebenarnya, hari ini dan ke depan sama dengan board().
 * `jobs` harus memuat order yang selesai sejak hari `from`, dan cfg.down maintenance sejak hari itu.
 */
export function boardRange(jobs: Job[], now: number, cfg: PlanConfig, from: string, count: number): DayRow[] {
  const round = (n: number) => Math.round(n * 10) / 10;
  const today = localDay(now, cfg.cal), begin = dayStart(from, cfg.cal);
  // board() melewati hari libur, jadi `count` baris dari hari ini pasti mencakup seluruh rentang.
  const ahead = Math.round((begin - dayStart(today, cfg.cal)) / DAY) + count;
  const known = new Map((ahead > 0 ? board(jobs, now, cfg, ahead, begin + count * DAY) : []).map((r) => [r.machine + r.day, r]));
  const out: DayRow[] = [];
  for (const m of MACHINE_LIST) {
    if (!cfg.norms[m]) continue;
    for (let n = 0, start = begin; n < count; n++, start += DAY) {
      const end = start + DAY, day = localDay(start + 1, cfg.cal), past = day < today, perMeter = (normOn(cfg, m, day)! * 100) / cfg.pct;
      const made = start <= now ? jobs.filter((j) => doneOn(j, m, start) && j.finished_at! < end) : [];
      const total = { count: made.length, printed: round(made.reduce((a, j) => a + j.meter, 0)) };
      const seconds = effectiveSeconds(start, end, cfg.cal);
      if (!seconds) {
        const segs: Seg[] = made.length ? [{ kind: 'done', meter: 0, start: Math.max(start, Math.min(...made.map((j) => j.started_at ?? j.finished_at!))), end: Math.max(...made.map((j) => j.finished_at!)), ...total, jobs: [...made].sort((a, b) => a.finished_at! - b.finished_at!).map(madeOf) }] : [];
        out.push({ day, machine: m, today: day === today, past, closed: true, capacity: 0, free: 0, ...total, segs });
      } else if (!past) out.push({ ...known.get(m + day)!, past, ...total });
      else {
        const shut = closing(start, cfg.cal), { segs, first } = pastSegs(jobs, m, addWorkSeconds(start, 0, cfg.cal), end, perMeter, cfg);
        const lost = segs.filter((x) => x.kind === 'lost').reduce((a, x) => a + x.meter, 0);
        for (const x of segs) {
          x.meter = round(x.meter); if (x.printed != null) x.printed = round(x.printed);
          if (x.kind !== 'done') x.end = Math.min(x.end!, shut);
          const j = x.kind === 'run' ? jobs.find((k) => k.order_no === x.order_no) : undefined;
          if (j) Object.assign(x, { customer: j.customer_name, due: dueOf(j, cfg.cal), unpaid: !j.paid });
        }
        out.push({ day, machine: m, today: false, past, capacity: round(seconds / perMeter), free: 0, first, lost: round(lost), ...total, segs });
      }
    }
  }
  return out;
}

/** Papan kapasitas: per mesin dan hari kerja, kotak berurutan menurut jam. Hari ini memakai kejadian sebenarnya: jam tanpa cetak hangus. */
export function board(jobs: Job[], now: number, cfg: PlanConfig, count = 7, until = Infinity) {
  const { slots, last } = plan(jobs, now, cfg);
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const round = (n: number) => Math.round(n * 10) / 10;
  const lateIds = new Set(jobs.filter((j) => !RUNNING.includes(j.status) && last.has(j.id) && finishOf(j, last, cfg) > dueOf(j, cfg.cal)).map((j) => j.id));
  const out: DayRow[] = [];
  for (const m of MACHINE_LIST) {
    const norm = cfg.norms[m];
    if (!norm) continue;
    const perMeter = (norm * 100) / cfg.pct;
    let start = dayStart(localDay(now, cfg.cal), cfg.cal);
    for (let n = 0, guard = 0; n < count && start < until && (until < Infinity || guard < 60); guard++, start += DAY) {
      const seconds = effectiveSeconds(start, start + DAY, cfg.cal);
      if (!seconds) continue;
      n++;
      const capacity = seconds / perMeter;
      const isToday = start <= now;
      const open = addWorkSeconds(start, 0, cfg.cal), from0 = Math.max(start, now), segs: Seg[] = [];
      let lastEnd = Math.max(open, from0), first: number | null = null;
      if (isToday && now > open) {
        const past = pastSegs(jobs, m, open, now, perMeter, cfg);
        segs.push(...past.segs);
        first = past.first;
      }
      // Maintenance yang sedang berjalan memakan jam mesin sampai perkiraan selesai.
      const downs = (cfg.down?.[m] ?? []).filter((w) => w.open);
      const downM = downIn(cfg, m, from0, start + DAY) / perMeter;
      if (downM >= 0.05) {
        const w = downs[0], end = Math.min(w.end, start + DAY), tail = segs[segs.length - 1];
        if (tail?.kind === 'down') { tail.meter += downM; tail.end = end; } else segs.push({ kind: 'down', meter: downM, start: Math.max(w.start, from0), end });
        lastEnd = Math.max(lastEnd, end);
      }
      for (const sl of slots.filter((x) => x.machine === m && x.end > from0 && x.start < start + DAY).sort((a, b) => a.start - b.start)) {
        const from = Math.max(sl.start, from0), to = Math.min(sl.end, start + DAY);
        const meter = (effectiveSeconds(from, to, cfg.cal) - covered(downs, from, to, cfg.cal)) / perMeter;
        const j = byId.get(sl.id)!;
        const kind: SegKind = RUNNING.includes(j.status) && j.stage === m ? 'run' : lateIds.has(j.id) ? 'late' : 'sch';
        const info = { order_no: j.order_no, customer: j.customer_name, due: dueOf(j, cfg.cal), unpaid: !j.paid };
        const begun = kind === 'run' ? segs.filter((x) => x.kind === 'run' && x.order_no === j.order_no).pop() : undefined;
        if (begun) Object.assign(begun, info, { meter: begun.meter + meter, end: to });
        else if (meter >= 0.05) segs.push({ kind, meter, ...info, start: from, end: to });
        lastEnd = Math.max(lastEnd, to);
      }
      const free = freeSeconds(slots, cfg, m, from0, start + DAY) / perMeter;
      if (free > 0.05) segs.push({ kind: 'free', meter: free, start: lastEnd, end: closing(start, cfg.cal) });
      const lost = segs.filter((x) => x.kind === 'lost').reduce((a, x) => a + x.meter, 0);
      for (const x of segs) { x.meter = round(x.meter); if (x.printed != null) x.printed = round(x.printed); }
      out.push({ day: localDay(start + 1, cfg.cal), machine: m, today: isToday, capacity: round(capacity), free: round(Math.max(0, free)), ...(isToday ? { first, lost: round(lost) } : {}), segs });
    }
  }
  return out;
}
