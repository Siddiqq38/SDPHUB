// Rekap kinerja Daily, Weekly, Monthly, Yearly dari seluruh data. Fungsi murni.
// Versi Apps Script-nya di apps-script/Code.gs harus sama.
import { effectiveSeconds, localDay, type CalendarConfig } from './calendar.ts';
import { deadlineTime, periodCapacity, slaDue, type DtfHist } from './capacity.ts';

export type Period = 'day' | 'week' | 'month' | 'year';
export const TARGETS = { ontimeMin: 95, rejectMax: 2, wasteMax: 3, utilMin: 70, utilMax: 90 };

export interface AOrder {
  id: number; service: string; type: string; source: string; status: string; stage: string; customer_name: string;
  meter: number; total: number; deadline: string | null; created_at: number; approved_at: number | null; started_at?: number | null; finished_at: number | null;
}
export interface Data {
  orders: AOrder[];
  payments: { amount: number; at: number }[];
  logs: { type: string; reason: string; value: number | null; counted: number; at: number }[];
  ledger: { sku_code: string; type: string; qty: number; at: number; note?: string | null }[];
  filmSkus: string[]; // PET film DTF
  meterSkus: string[];
  firstOrderAt: number | null; // awal operasional: kapasitas sebelum itu tidak dihitung
  ready: { id: number; at: number }[]; // waktu dikemas (siap kirim)
  cycle?: { at: number; system: number; counted: number }[]; // baris Cycle Count yang sudah diposting
  notes?: { kpi: string; note: string; by: string; at: number }[]; // catatan KPI periode ini
  kpi?: KpiConfig;
}
export interface Cfg { cal: CalendarConfig; norms: { dtf: number | null; subp: number | null; cal: number | null }; dtfHist?: DtfHist[] }

const DAY = 864e5;

// ---------- KPI ----------
// Delapan KPI dari rencana KPI SDP. Target dan bobot bisa diubah di Pengaturan (kunci 'kpi', JSON).
// Revenue dan output: target per BULAN (26 hari kerja), otomatis disesuaikan dengan hari kerja periode.
// Output kosong = 70% kapasitas mesin pada periode. Bobot usulan: 20/15/10/15/15/10/5/10.
export interface KpiDef { key: string; name: string; unit: 'rp' | 'm' | '%'; dir: 'up' | 'down'; target: number | null; weight: number; formula: string; monthly?: boolean }
export const KPI_DEFS: KpiDef[] = [
  { key: 'revenue', name: 'Revenue', unit: 'rp', dir: 'up', target: null, weight: 20, monthly: true, formula: 'Total nilai order DTF + Sublim (semua sumber, termasuk Moka dan DTF Pro)' },
  { key: 'outDtf', name: 'Output cetak DTF', unit: 'm', dir: 'up', target: null, weight: 15, monthly: true, formula: 'Total meter DTF selesai cetak' },
  { key: 'outSub', name: 'Output cetak Sublim', unit: 'm', dir: 'up', target: null, weight: 10, monthly: true, formula: 'Total meter sublim selesai press' },
  { key: 'waste', name: 'Material waste rate', unit: '%', dir: 'down', target: 8, weight: 15, formula: '(Bahan terpakai - bahan jadi produk) / bahan terpakai, PET film dan kertas' },
  { key: 'reject', name: 'Internal reject rate', unit: '%', dir: 'down', target: 2, weight: 15, formula: 'Meter reject / total meter cetak' },
  { key: 'otd', name: 'On-Time Delivery (OTD)', unit: '%', dir: 'up', target: 95, weight: 10, formula: 'Order siap sesuai janji (deadline atau SLA) / order siap' },
  { key: 'complaint', name: 'Complaint / retur rate', unit: '%', dir: 'down', target: 1, weight: 5, formula: 'Order dikomplain / total order (butuh log komplain)' },
  { key: 'accuracy', name: 'Stock Accuracy', unit: '%', dir: 'up', target: 95, weight: 10, formula: 'Roll / kemasan dengan selisih <= 2% / semua yang dihitung di Cycle Count' },
];
export type KpiConfig = Record<string, { target: number | null; weight: number }>;
export const WORKDAYS_PER_MONTH = 26;
/** Gabungkan isi pengaturan 'kpi' (JSON) dengan bawaan. Isi rusak diabaikan. */
export function kpiConfig(raw: string | undefined | null): KpiConfig {
  let saved: any = {};
  try { saved = raw ? JSON.parse(raw) : {}; } catch { saved = {}; }
  const out: KpiConfig = {};
  for (const d of KPI_DEFS) {
    const s = saved && typeof saved === 'object' ? saved[d.key] : null;
    const target = s && 'target' in s ? (typeof s.target === 'number' && Number.isFinite(s.target) && s.target >= 0 ? s.target : null) : d.target;
    const weight = s && typeof s.weight === 'number' && Number.isFinite(s.weight) && s.weight >= 0 ? s.weight : d.weight;
    out[d.key] = { target, weight };
  }
  return out;
}
/** Validasi isi pengaturan KPI dari layar. Mengembalikan JSON yang disimpan, atau pesan salah. */
export function kpiCheck(v: unknown): string | { error: string } {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { error: 'Format KPI tidak valid' };
  const out: KpiConfig = {};
  for (const [k, x] of Object.entries(v as Record<string, any>)) {
    const d = KPI_DEFS.find((d) => d.key === k);
    if (!d) return { error: `KPI "${k}" tidak dikenal` };
    if (!x || typeof x !== 'object') return { error: 'Format KPI tidak valid' };
    const t = x.target, w = x.weight;
    if (t !== null && !(typeof t === 'number' && Number.isFinite(t) && t >= 0 && t < 1e13)) return { error: `Target ${d.name} harus angka 0 atau lebih, atau kosong` };
    if (d.unit === '%' && t !== null && t > 100) return { error: `Target ${d.name} maksimal 100%` };
    if (!(typeof w === 'number' && Number.isFinite(w) && w >= 0 && w <= 100)) return { error: `Bobot ${d.name} diisi 0 sampai 100` };
    out[k] = { target: t, weight: w };
  }
  return JSON.stringify(out);
}
const round1 = (n: number) => Math.round(n * 10) / 10;
const pct = (a: number, b: number) => (b > 0 ? round1((a / b) * 100) : null);
const dayStart = (day: string, cal: CalendarConfig) => Date.parse(day + 'T00:00:00Z') - cal.offsetMin * 60000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Rentang periode yang memuat `date`, dan periode pembanding sebelumnya. Minggu laporan: Senin sampai Sabtu (lembur Minggu ikut). */
export function ranges(period: Period, date: string, cal: CalendarConfig) {
  const base = Date.parse(date + 'T00:00:00Z');
  const d = new Date(base);
  let first = date, next: string, previous: string;
  if (period === 'day') {
    next = iso(base + DAY);
    let p = base - DAY;
    for (let i = 0; i < 14 && !effectiveSeconds(dayStart(iso(p), cal), dayStart(iso(p), cal) + DAY, cal); i++) p -= DAY; // hari kerja sebelumnya
    previous = iso(p);
  } else if (period === 'week') {
    const monday = base - ((d.getUTCDay() + 6) % 7) * DAY;
    first = iso(monday); next = iso(monday + 7 * DAY); previous = iso(monday - 7 * DAY);
  } else if (period === 'month') {
    first = iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)); next = iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)); previous = iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1));
  } else {
    first = `${d.getUTCFullYear()}-01-01`; next = `${d.getUTCFullYear() + 1}-01-01`; previous = `${d.getUTCFullYear() - 1}-01-01`;
  }
  const current = { from: dayStart(first, cal), to: dayStart(next, cal) };
  const prev = period === 'day' ? { from: dayStart(previous, cal), to: dayStart(previous, cal) + DAY } : { from: dayStart(previous, cal), to: current.from };
  return { current, previous: prev };
}

/** Internal usage PET film di mesin DTF (lihat src/lib/film.ts), selain test print. */
const INTERNAL = ['Cek nozzle', 'Test print QC', 'Test PET film baru', 'Margin akhir roll', 'Margin cetak', 'Test maintenance'];
/** Head to head PET film: print bagus (Produksi) dibanding semua pemakaian lain. Pindahan Produksi bernilai positif ikut mengurangi. */
export function film(data: Data, range: { from: number; to: number }, skus: string[] = data.filmSkus) {
  const rows = data.ledger.filter((l) => l.at >= range.from && l.at < range.to && skus.includes(l.sku_code) && ['Produksi', 'Test print', ...INTERNAL, 'Reject', 'Refund', 'Waste', 'Habis', 'Opname'].includes(l.type) && (l.qty < 0 || l.type === 'Produksi'));
  const of = (...types: string[]) => round1(rows.filter((l) => types.includes(l.type)).reduce((a, l) => a - l.qty, 0));
  const good = of('Produksi'), test = of('Test print'), reject = of('Reject'), refund = of('Refund'), waste = of('Waste'), other = of('Habis', 'Opname'), internal = of(...INTERNAL);
  const total = round1(good + test + internal + reject + refund + waste + other);
  const keys = [...new Set(rows.filter((l) => l.type !== 'Produksi').map((l) => l.type + '|' + (l.note || 'Tanpa keterangan')))];
  const reasons = keys.map((k) => {
    const [type, reason] = [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)];
    return { type, reason, meter: of2(rows.filter((l) => l.type === type && (l.note || 'Tanpa keterangan') === reason)) };
  }).sort((a, b) => b.meter - a.meter || (a.type + a.reason < b.type + b.reason ? -1 : 1)).slice(0, 20);
  return { total, good, test, internal, reject, refund, waste, other, yield: pct(good, total), reasons };
}
const of2 = (list: { qty: number }[]) => round1(list.reduce((a, l) => a - l.qty, 0));

export function summarize(data: Data, range: { from: number; to: number }, now: number, cfg: Cfg) {
  const inside = (t: number | null | undefined) => t != null && t >= range.from && t < range.to;
  const sum = <T>(list: T[], f: (x: T) => number) => list.reduce((a, x) => a + f(x), 0);
  const created = data.orders.filter((o) => inside(o.created_at) && o.status !== 'ditolak');
  const value = sum(created, (o) => o.total);
  const summary = {
    orders: created.length, meter: round1(sum(created, (o) => o.meter)), value,
    paid: sum(data.payments.filter((p) => inside(p.at)), (p) => p.amount),
    aov: created.length ? Math.round(value / created.length) : 0,
  };

  // Produksi: meter dihitung saat tahap akhir selesai; print sublim mengikuti press.
  const finished = data.orders.filter((o) => inside(o.finished_at));
  const meterOf = (service: string) => sum(finished.filter((o) => o.service === service), (o) => o.meter);
  const end = Math.min(range.to, now);
  const begin = data.firstOrderAt === null ? end : Math.max(range.from, dayStart(localDay(data.firstOrderAt, cfg.cal), cfg.cal));
  const machines = (['dtf', 'subp', 'cal'] as const).map((m) => {
    const meter = round1(meterOf(m === 'dtf' ? 'dtf' : 'sub'));
    const cap = periodCapacity(m, begin, end, cfg);
    const capacity = cap == null ? null : round1(cap);
    return { machine: m, meter, capacity, util: capacity ? pct(meter, capacity) : null };
  });

  const byId = new Map(data.orders.map((o) => [o.id, o]));
  const done = data.ready.filter((r) => inside(r.at) && byId.has(r.id) && r.at >= byId.get(r.id)!.created_at).map((r) => ({ o: byId.get(r.id)!, at: r.at }));
  const onTime = done.filter(({ o, at }) => at <= (o.deadline ? deadlineTime(o.deadline, cfg.cal) : slaDue(o.approved_at ?? o.created_at, cfg.cal))).length;
  const leads = done.filter(({ o }) => o.approved_at).map(({ o, at }) => (at - o.approved_at!) / 3600000);
  const ready = { count: done.length, ontime: onTime, pct: pct(onTime, done.length), leadHours: leads.length ? round1(sum(leads, (x) => x) / leads.length) : null };

  const produced = round1(sum(finished, (o) => o.meter));
  const rejectM = round1(sum(data.logs.filter((l) => l.type === 'Reject' && inside(l.at)), (l) => Number(/([0-9]+(?:\.[0-9]+)?) m /.exec(l.reason)?.[1] ?? 0)));
  const used = data.ledger.filter((l) => inside(l.at) && (l.qty < 0 || l.type === 'Produksi') && data.meterSkus.includes(l.sku_code) && ['Produksi', 'Test print', 'Reject', 'Refund', 'Waste'].includes(l.type));
  const usedOf = (type?: string) => round1(sum(used.filter((l) => !type || l.type === type), (l) => -l.qty));
  const quality = { produced, rejectM, rejectPct: pct(rejectM, produced), usedM: usedOf(), testM: usedOf('Test print'), wasteM: usedOf('Waste'), wastePct: pct(usedOf('Waste'), usedOf()) };

  const group = (keys: string[], of: (o: AOrder) => string) => keys.map((key) => {
    const list = created.filter((o) => of(o) === key);
    return { key, orders: list.length, meter: round1(sum(list, (o) => o.meter)), value: sum(list, (o) => o.total) };
  });
  const names = [...new Set(created.map((o) => o.customer_name))];
  const sales = {
    service: group(['dtf', 'sub'], (o) => o.service),
    type: group(['retail', 'maklon'], (o) => o.type),
    source: group(['WhatsApp', 'Datang langsung', 'Toko', 'Moka', 'DTF Pro'], (o) => o.source),
    top: group(names, (o) => o.customer_name).sort((a, b) => b.value - a.value || (a.key < b.key ? -1 : 1)).slice(0, 10),
  };

  const lost = data.logs.filter((l) => l.type === 'Loss Sales' && l.counted && inside(l.at));
  const reasonOf = (r: string) => (r.startsWith('Kapasitas penuh') ? 'Kapasitas penuh' : r);
  const reasons = [...new Set(lost.map((l) => reasonOf(l.reason)))].map((reason) => {
    const list = lost.filter((l) => reasonOf(l.reason) === reason);
    return { reason, count: list.length, value: sum(list, (l) => l.value ?? 0) };
  }).sort((a, b) => b.value - a.value || (a.reason < b.reason ? -1 : 1));
  const loss = { count: lost.length, value: sum(lost, (l) => l.value ?? 0), reasons };

  // Rata-rata menit cetak per meter (mulai sampai selesai cetak), termasuk order DTF Pro.
  const timed = finished.filter((o) => o.started_at && o.finished_at! > o.started_at && o.meter > 0 && (o.finished_at! - o.started_at) < 2 * DAY);
  const perM = (service: string) => {
    const list = timed.filter((o) => o.service === service);
    const m = sum(list, (o) => o.meter);
    return m > 0 ? round1(sum(list, (o) => (o.finished_at! - o.started_at!) / 60000) / m) : null;
  };
  const printMinPerM = { dtf: perM('dtf'), sub: perM('sub') };

  const counted = (data.cycle ?? []).filter((l) => inside(l.at));
  const accurate = counted.filter((l) => { const d = Math.abs(l.counted - l.system); return d < 1e-9 || (l.system > 0 && (d / l.system) * 100 <= 2 + 1e-9); }).length;
  const stock = { lines: counted.length, accurate, pct: pct(accurate, counted.length) };
  const material = film(data, range, data.meterSkus);

  return { summary, machines, ready, quality, sales, loss, film: film(data, range), printMinPerM, stock, material };
}

/** Hari kerja yang sudah berjalan dalam rentang (hari ini dihitung sebagian). */
export function workDays(range: { from: number; to: number }, now: number, cal: CalendarConfig) {
  let n = 0;
  const end = Math.min(range.to, now);
  for (let t = range.from; t < end; t += DAY) {
    const full = effectiveSeconds(t, t + DAY, cal);
    if (full > 0) n += Math.min(1, effectiveSeconds(t, Math.min(t + DAY, end), cal) / full);
  }
  return Math.round(n * 100) / 100;
}

type Summary = ReturnType<typeof summarize>;
/** Nilai, target, status, dan skor tiap KPI untuk satu periode. */
export function kpis(s: Summary, cfgKpi: KpiConfig, days: number, utilMin = TARGETS.utilMin) {
  const actual: Record<string, number | null> = {
    revenue: s.summary.value,
    outDtf: s.machines.find((m) => m.machine === 'dtf')!.meter,
    outSub: s.machines.find((m) => m.machine === 'cal')!.meter,
    waste: s.material.total > 0 ? round1(100 - (s.material.yield ?? 0)) : null,
    reject: s.quality.rejectPct,
    otd: s.ready.pct,
    complaint: null,
    accuracy: s.stock.pct,
  };
  const items = KPI_DEFS.map((d) => {
    const c = cfgKpi[d.key] ?? { target: d.target, weight: d.weight };
    let target = c.target, auto = false;
    if (d.monthly && target !== null) target = Math.round((target / WORKDAYS_PER_MONTH) * days * 10) / 10;
    if (target === null && (d.key === 'outDtf' || d.key === 'outSub')) {
      const cap = s.machines.find((m) => m.machine === (d.key === 'outDtf' ? 'dtf' : 'subp'))!.capacity;
      if (cap) { target = round1((cap * utilMin) / 100); auto = true; }
    }
    if (d.unit === 'rp' && target !== null) target = Math.round(target);
    const v = actual[d.key];
    let status: 'ok' | 'bad' | 'nodata' | 'notarget' = 'nodata', score: number | null = null;
    if (v !== null && v !== undefined) {
      if (target === null) status = 'notarget';
      else if (d.dir === 'up') { status = v >= target ? 'ok' : 'bad'; score = target > 0 ? Math.min(1, v / target) : 1; }
      else { status = v <= target ? 'ok' : 'bad'; score = v <= target ? 1 : v > 0 ? Math.max(0, target / v) : 0; }
    }
    return { key: d.key, name: d.name, unit: d.unit, dir: d.dir, formula: d.formula, weight: c.weight, target, auto, actual: v ?? null, status, score: score === null ? null : Math.round(score * 1000) / 1000 };
  });
  const scored = items.filter((i) => i.score !== null && i.weight > 0);
  const w = scored.reduce((a, i) => a + i.weight, 0);
  return { items, score: w > 0 ? round1((scored.reduce((a, i) => a + i.weight * i.score!, 0) / w) * 100) : null, weightUsed: w, weightTotal: items.reduce((a, i) => a + i.weight, 0) };
}

/** Kelompok waktu untuk grafik tren: harian = 14 hari sampai tanggal itu; mingguan dan bulanan = per hari; tahunan = per bulan. */
export function buckets(period: Period, date: string, cal: CalendarConfig) {
  const { from, to } = ranges(period, date, cal).current;
  const out: { key: string; from: number; to: number }[] = [];
  if (period === 'year') {
    const year = Number(date.slice(0, 4));
    for (let m = 0; m < 12; m++) {
      const first = iso(Date.UTC(year, m, 1));
      out.push({ key: first.slice(0, 7), from: dayStart(first, cal), to: dayStart(iso(Date.UTC(year, m + 1, 1)), cal) });
    }
  } else {
    for (let t = period === 'day' ? from - 13 * DAY : from; t < to; t += DAY) out.push({ key: localDay(t, cal), from: t, to: t + DAY });
  }
  return out;
}

export function trend(data: Data, list: ReturnType<typeof buckets>) {
  const sum = <T>(items: T[], f: (x: T) => number) => items.reduce((a, x) => a + f(x), 0);
  return list.map((b) => {
    const inside = (t: number | null) => t != null && t >= b.from && t < b.to;
    const created = data.orders.filter((o) => inside(o.created_at) && o.status !== 'ditolak');
    const finished = data.orders.filter((o) => inside(o.finished_at));
    const meter = (service: string) => round1(sum(finished.filter((o) => o.service === service), (o) => o.meter));
    const f = film(data, b);
    const rejectM = round1(sum(data.logs.filter((l) => l.type === 'Reject' && inside(l.at)), (l) => Number(/([0-9]+(?:\.[0-9]+)?) m /.exec(l.reason)?.[1] ?? 0)));
    return {
      filmGood: f.good, filmLoss: round1(f.total - f.good), rejectM,
      key: b.key, orders: created.length, value: sum(created, (o) => o.total), paid: sum(data.payments.filter((p) => inside(p.at)), (p) => p.amount),
      dtf: meter('dtf'), sub: meter('sub'),
    };
  });
}

export function report(data: Data, period: Period, date: string, now: number, cfg: Cfg) {
  const r = ranges(period, date, cfg.cal);
  const current = summarize(data, r.current, now, cfg), previous = summarize(data, r.previous, now, cfg);
  const kc = data.kpi ?? kpiConfig(null);
  const kpiNow = kpis(current, kc, workDays(r.current, now, cfg.cal)), kpiBefore = kpis(previous, kc, workDays(r.previous, now, cfg.cal));
  const notes = data.notes ?? [];
  const kpi = {
    score: kpiNow.score, previousScore: kpiBefore.score, weightUsed: kpiNow.weightUsed, weightTotal: kpiNow.weightTotal,
    items: kpiNow.items.map((i) => {
      const p = kpiBefore.items.find((x) => x.key === i.key)!;
      const n = notes.filter((x) => x.kpi === i.key).sort((a, b) => b.at - a.at)[0];
      return { ...i, previous: p.actual, previousTarget: p.target, previousStatus: p.status, note: n ? { text: n.note, by: n.by, at: n.at } : null };
    }),
  };
  return {
    period, date, targets: TARGETS, kpi,
    from: localDay(r.current.from, cfg.cal), to: localDay(r.current.to - 1, cfg.cal),
    previousFrom: localDay(r.previous.from, cfg.cal), previousTo: localDay(r.previous.to - 1, cfg.cal),
    current, previous,
    trend: trend(data, buckets(period, date, cfg.cal)),
    // Tren periode pembanding, per urutan hari/bulan yang sama (untuk garis "periode lalu").
    trendPrevious: period === 'day' ? null : trend(data, buckets(period, localDay(r.previous.from, cfg.cal), cfg.cal)),
  };
}
