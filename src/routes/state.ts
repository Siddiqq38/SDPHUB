import { Hono } from 'hono';
import { localDay } from '../lib/calendar.ts';
import { kpiConfig } from '../lib/analytics.ts';
import { bkBoard, board, days, plan, slaDue, suggestShifts } from '../lib/capacity.ts';
import { bkView, bookingRows, bookingState, customerOf } from './bookings.ts';
import { activeJobs, planConfig } from './capacity.ts';
import { materialPlan } from './inventory.ts';
import { cycleState } from './cycle.ts';
import { mokaState } from './moka.ts';
import { filmState } from './film.ts';
import { supplyState } from './supply.ts';
import { maintDown, maintState } from './maintenance.ts';
import { SHIFT2_DEFAULT } from './daily.ts';
import { candidates, freeOf } from '../lib/materials.ts';
import { soldOf } from '../lib/sold.ts';
import { WORK_BLOCKS_DEFAULT, authn, calendarOf, loadSettings, now, numericSettings, overtimeOf, pagesOf, type AppEnv } from '../core.ts';
import { ACCESS_DEFAULT, GRANTABLE, ORDER_PAGES, type Page } from '../domain.ts';

export const stateRoutes = new Hono<AppEnv>();
stateRoutes.use('*', authn);

// Satu potret data untuk layar, disaring menurut menu yang boleh dibuka peran.
stateRoutes.get('/', async (c) => {
  const db = c.env.DB;
  const u = c.get('user');
  const master = u.role === 'master';
  // Menu Booking hanya untuk akun customer.
  const pages: Page[] = master ? [...GRANTABLE.filter((p) => p !== 'booking'), 'atur', 'pengguna', 'akses', 'data', 'akun'] : [...(await pagesOf(db, u.role)).filter((p) => p !== 'booking' || u.role === 'customer'), 'akun'];
  const has = (...p: Page[]) => p.some((x) => pages.includes(x));
  const raw = await loadSettings(db);
  const out: Record<string, unknown> = {
    features: ['putawayMany', 'report', 'kpi', 'adjustment', 'maintenance', 'booking'],
    api: 33, // versi kontrak; layar memberi peringatan bila server belum diperbarui
    me: { code: u.code, name: u.name, role: u.role, store: u.store },
    pages,
    today: localDay(now(), calendarOf(raw)),
    calendar: calendarOf(raw),
    settings: numericSettings(raw),
    kpi: kpiConfig(raw.kpi),
    orders: [], customers: [], skus: [], ledger: [], loss: [], qcReports: [], users: [], access: {},
  };

  if (has(...ORDER_PAGES)) {
    // Semua order yang masih berjalan, ditambah 300 order selesai/ditolak terbaru. Store Head hanya miliknya.
    const mine = u.role === 'store';
    const rows = await db.prepare(
      `SELECT o.*, cu.code AS cust_code FROM orders o LEFT JOIN customers cu ON cu.id = o.customer_id
       WHERE (o.status NOT IN ('selesai','ditolak') OR o.id IN (SELECT id FROM orders WHERE status IN ('selesai','ditolak') ORDER BY id DESC LIMIT 300))
       ${mine ? 'AND o.created_by = ?' : ''} ORDER BY o.id`,
    ).bind(...(mine ? [u.code] : [])).all<any>();
    const ids = new Set(rows.results.map((r) => r.id));
    const pays = ids.size
      ? (await db.prepare('SELECT p.* FROM payments p WHERE p.order_id >= ? ORDER BY p.id').bind(Math.min(...ids)).all<any>()).results.filter((p) => ids.has(p.order_id))
      : [];
    const byOrder = new Map<number, any[]>();
    for (const p of pays) (byOrder.get(p.order_id) ?? byOrder.set(p.order_id, []).get(p.order_id)!).push({ id: p.id, amount: p.amount, method: p.method, by: p.by_user, at: p.at, moka: p.moka_ref ?? null });
    // Nomor WhatsApp hanya untuk peran yang berurusan dengan customer.
    const seeContact = master || ['cs', 'crm', 'store', 'spv', 'manager', 'fat'].includes(u.role);
    out.orders = rows.results.map((o) => ({
      dbId: o.id, id: o.order_no, track: o.track_code, type: o.type, service: o.service, custCode: o.cust_code, customer: o.customer_name,
      wa: seeContact ? o.wa : '', source: o.source, store: o.store ?? '-', items: JSON.parse(o.items), total: o.total, meter: o.meter, file: o.file_ref, fileKey: o.file_key,
      deadline: o.deadline, note: o.note, status: o.status, stage: o.stage, priority: !!o.priority, issue: o.issue, reworkM: o.rework_m, process: o.process,
      receiver: o.receiver, fabric: o.fabric_sku, slotAt: o.slot_at, giNo: o.gi_no, files: o.files ?? null, mokaRef: o.moka_ref ?? null, filmM: o.film_m ?? o.meter, handed: o.handed_at, createdBy: o.created_by, created: o.created_at, approved: o.approved_at, started: o.started_at, finished: o.finished_at ?? null, pay: byOrder.get(o.id) ?? [],
    }));
  }
  // Jadwal kapasitas memakai semua order (tanpa nama customer), agar Store Head melihat sisa slot yang benar.
  if (has('input', 'dashboard', 'produksi', 'papan')) {
    const t = now(), jobs = await activeJobs(db), cfg = { ...planConfig(raw), down: await maintDown(db, t, calendarOf(raw)) };
    out.capacity = {
      days: days(jobs, t, cfg), slots: plan(jobs, t, cfg).slots, slaDue: slaDue(t, cfg.cal),
      overtime: overtimeOf(raw).filter((o) => o.day >= (out.today as string)),
    };
    if (has('papan')) {
      Object.assign(out.capacity as object, { board: board(jobs, t, cfg), suggest: suggestShifts(jobs, t, cfg) });
      out.shifts = (await db.prepare("SELECT id, order_no AS id_order, reason, by_user AS by, at FROM logs WHERE type = 'Geser Slot' ORDER BY id DESC LIMIT 30").all()).results;
      out.bookings = await bookingState(db, t);
    }
  }
  if (u.role === 'customer' && has('booking')) {
    // Customer hanya menerima papan tanpa nama, booking miliknya, dan aturan booking. Harga dan KPI tidak dikirim.
    const t = now(), cal = calendarOf(raw), jobs = await activeJobs(db), cfg = { ...planConfig(raw), down: await maintDown(db, t, cal) };
    const cust = await customerOf(db, u), s = out.settings as Record<string, number | null>;
    out.settings = { bookingMin: s.bookingMin, bookingMax: s.bookingMax, bookingMaxM: s.bookingMaxM, capPct: s.capPct };
    out.kpi = null;
    out.booking = {
      customer: cust ? { code: cust.code, name: cust.name } : null,
      board: bkBoard(board(jobs, t, cfg), cust ? Number(cust.id) : -1),
      mine: cust ? (await bookingRows(db, 'WHERE customer_id = ? ORDER BY id DESC LIMIT 20', cust.id)).map((r) => bkView(r, t)) : [],
    };
  }
  out.workBlocks = raw.work_blocks || WORK_BLOCKS_DEFAULT;
  out.shift2Start = raw.shift2_start || SHIFT2_DEFAULT;
  // Daftar customer tidak dikirim seluruhnya; layar mencarinya lewat /api/customers/search.
  if (has('input', 'pelanggan')) out.customerCount = (await db.prepare('SELECT COUNT(*) n FROM customers').first<{ n: number }>())!.n;
  if (has('stok', 'dashboard', 'cycle')) {
    out.skus = (await db.prepare(`SELECT code, name, svc, unit, ROUND((SELECT COALESCE(SUM(l.qty_left), 0) FROM lots l WHERE l.sku_code = skus.code AND l.status = 'tersedia')::numeric, 3)::float8 AS stock, min_stock AS min, machine, kind, reorder_pcs AS reorder, (SELECT COUNT(*) FROM lots l WHERE l.sku_code = skus.code AND l.status <> 'habis')::int AS packs, pack_qty AS pack, use_per_m AS "perM" FROM skus ORDER BY code`).all()).results;
  }
  if (has('stok')) {
    // Terjual SKU jasa dan barang jadi: order bulan berjalan (ambil 32 hari terakhir, disaring per hari WITA).
    const cal = calendarOf(raw);
    const recent = (await db.prepare('SELECT service, type, meter, status, created_at, items FROM orders WHERE created_at >= ?').bind(now() - 32 * 864e5).all<any>()).results;
    out.sold = soldOf(recent, out.skus as any[], out.today as string, (ms) => localDay(Number(ms), cal));
  }
  if (has('stok', 'cycle')) {
    // Semua roll yang masih ada, ditambah 100 roll habis terbaru.
    out.lots = (await db.prepare(
      `SELECT lot_code AS lot, sku_code AS sku, batch, qty_initial AS initial, qty_left AS left, bin, status, supplier, doc_no AS doc, received_by AS by, received_at AS at
       FROM lots WHERE status <> 'habis' OR id IN (SELECT id FROM lots WHERE status = 'habis' ORDER BY id DESC LIMIT 100) ORDER BY id`,
    ).all()).results;
    out.bins = (await db.prepare('SELECT code, note FROM bins ORDER BY code').all()).results;
    if (has('stok')) out.ledger = (await db.prepare('SELECT at, sku_code AS code, lot_code AS lot, type, qty, ref, note, by_user AS by FROM stock_ledger ORDER BY id DESC LIMIT 200').all()).results;
    out.adjustments = (await db.prepare("SELECT at, ref AS no, sku_code AS code, lot_code AS lot, qty, note, by_user AS by FROM stock_ledger WHERE type = 'Adjustment' ORDER BY id DESC LIMIT 100").all()).results;
  }
  if (has('cycle')) out.cycle = await cycleState(db, u.role);
  if (has('bayar')) out.moka = await mokaState(db);
  if (has('input', 'produksi', 'stok', 'dashboard')) {
    const plan = await materialPlan(db);
    out.materials = { needs: plan.needs, booked: plan.booked };
    // Roll di rak (untuk form selesai produksi) dan daftar kain (untuk input order sublim).
    out.rolls = plan.lots.map((l) => ({ lot: l.lot_code, sku: l.sku_code, bin: l.bin, left: l.qty_left }));
    out.mainSkus = Object.fromEntries((['dtf', 'subp', 'cal'] as const).map((s) => [s, candidates(plan.skus, s, null)]));
    out.fabrics = candidates(plan.skus, 'cal', null).map((code) => ({ code, name: plan.skus.find((k) => k.code === code)!.name, free: freeOf([code], plan.lots, plan.booked) }));
  }
  if (has('produksi', 'stok')) {
    // PET film DTF: roll terpasang dan kegiatan hari ini (sejak 00.00 WITA).
    const cal = calendarOf(raw);
    out.film = await filmState(db, Date.parse(localDay(now(), cal) + 'T00:00:00Z') - cal.offsetMin * 60000);
  }
  // Maintenance mesin: yang berjalan (mesin tidak mencetak) dan riwayat terakhir.
  if (has('produksi', 'dashboard', 'papan', 'input')) out.maintenance = await maintState(db, calendarOf(raw));
  // Tinta dan powder DTF: botol / pack terpasang di mesin dan sisa di rak.
  if (has('produksi', 'stok', 'dashboard')) { const cal = calendarOf(raw); out.supply = await supplyState(db, Date.parse(localDay(now(), cal) + 'T00:00:00Z') - cal.offsetMin * 60000); }
  if (has('loss', 'dashboard', 'laporan')) {
    out.loss = (await db.prepare(`SELECT id AS "logId", order_no AS id, type, reason, value, counted AS count, at FROM logs WHERE type <> 'Geser Slot' ORDER BY id DESC LIMIT 300`).all()).results;
  }
  if (has('qc', 'produksi')) {
    const rows = await db.prepare('SELECT * FROM qc_reports ORDER BY id DESC LIMIT 60').all<any>();
    out.qcReports = rows.results.reverse().map((r) => ({
      id: r.id, machine: r.machine, day: r.day, ng: JSON.parse(r.ng), note: r.note ?? '', action: r.action ?? '', photos: JSON.parse(r.photos),
      status: r.status, by: r.by_user, at: r.at, approvedBy: r.approved_by, leaderNote: r.leader_note ?? '',
    }));
  }
  if (master) {
    out.users = (await db.prepare('SELECT id, code, name, role, store, active, must_change_password FROM users ORDER BY id').all()).results;
    const rows = await db.prepare('SELECT role, pages FROM role_access').all<{ role: string; pages: string }>();
    out.access = { ...ACCESS_DEFAULT, ...Object.fromEntries(rows.results.map((r) => [r.role, JSON.parse(r.pages)])) };
  }
  c.header('Cache-Control', 'private, no-store');
  return c.json(out);
});
