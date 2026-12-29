import { Hono } from 'hono';
import { localDay } from '../lib/calendar.ts';
import type { Db } from '../db.ts';
import {
  allow, audit, authn, bad, calendarOf, conflict, forbidden, intParam, loadSettings, notFound, now, numericSettings, oneOf, optStr, readJson, reqNum, reqStr,
  rule, type AppEnv, type Ctx,
} from '../core.ts';
import { evaluate } from './capacity.ts';
import { consumeForOrder, materialData, reclassify } from './inventory.ts';
import { cmOf, consumeLoaded } from './film.ts';
import { consumeLoadedPaper, followMachine, startWarnings } from './supply.ts';
import { NO_AREA } from './moka.ts';
import { openMaint } from './maintenance.ts';
import { candidates } from '../lib/materials.ts';
import { CURING, DEADLINE_RE, FILE_CHECKS, QC_CHECKS, buildItems, filesOf, filmMeter, meterOf, newResi, printMeter, totalOf, type Item } from '../domain.ts';

export const orderRoutes = new Hono<AppEnv>();
orderRoutes.use('*', authn);

const METHODS = ['Transfer', 'QRIS', 'Tunai'] as const;
const FINISH_RESULTS = ['fg', 'partial', 'total'] as const;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** Jalankan perubahan order dalam satu transaksi dengan baris order terkunci. */
async function withOrder<T>(c: Ctx, id: number, fn: (db: Db, o: any) => Promise<T>): Promise<T> {
  return c.env.DB.tx(async (db) => {
    const o = await db.prepare('SELECT * FROM orders WHERE id = ? FOR UPDATE').bind(id).first<any>();
    if (!o) throw notFound('Order tidak ditemukan');
    const u = c.get('user');
    if (u.role === 'store' && o.created_by !== u.code) throw notFound('Order tidak ditemukan'); // Store Head hanya order miliknya
    return fn(db, o);
  });
}
const paidOf = async (db: Db, orderId: number) =>
  (await db.prepare('SELECT COALESCE(SUM(amount),0) s FROM payments WHERE order_id = ?').bind(orderId).first<{ s: number }>())!.s;

/** Order masuk antrian cetak bila sudah lunas (status bayar; 'cek' untuk order lama). File desain tidak lagi syarat. */
async function release(db: Db, orderId: number): Promise<boolean> {
  const o = await db.prepare('SELECT status, total, file_ref, file_key, source FROM orders WHERE id = ?').bind(orderId).first<any>();
  if (!['cek', 'bayar'].includes(o.status) || (await paidOf(db, orderId)) < o.total) return false; // 'cek' hanya untuk order lama
  // Order dari Moka tanpa file desain tetap masuk antrian (sama dengan Input Order tanpa berkas); CS boleh melengkapi file kapan saja sebelum cetak.
  await db.prepare("UPDATE orders SET status = 'antrian', approved_at = ? WHERE id = ?").bind(now(), orderId).run();
  return true;
}

async function checkArtwork(db: Db, key: string | null, userId: number) {
  if (!key) return;
  const f = await db.prepare("SELECT 1 FROM files WHERE key = ? AND kind = 'artwork' AND confirmed = 1 AND uploaded_by = ?").bind(key, userId).first();
  if (!f) throw bad('Berkas unggahan tidak ditemukan');
}

// ---- Input order (CS atau Store Head) ----
orderRoutes.post('/', async (c) => {
  await allow(c, ['cs', 'store'], 'input');
  const u = c.get('user');
  const b = await readJson(c);
  const requestKey = reqStr(b, 'request_key', 64);
  const type = oneOf(b, 'type', ['retail', 'maklon'] as const);
  const service = oneOf(b, 'service', ['dtfr', 'dtfm', 'sub'] as const);
  const source = u.role === 'store' ? 'Toko' : oneOf(b, 'source', ['WhatsApp', 'Datang langsung', 'Toko'] as const);
  const fileRef = optStr(b, 'file_ref', 300) ?? ''; // berkas tidak wajib: input order, lalu pelunasan
  const fileKey = optStr(b, 'file_key', 200);
  const deadline = optStr(b, 'deadline', 16);
  if (deadline && !DEADLINE_RE.test(deadline)) throw bad('Format deadline tidak valid');
  // Semua order (DTF, Sublim, retail, B2B) lunas dulu baru dicetak. Lunas dikonfirmasi FAT, bukan saat input.
  if (b.paid_method != null || b.pay_term != null) throw bad('Pembayaran dikonfirmasi FAT setelah customer membayar, bukan saat input order');

  const result = await c.env.DB.tx(async (db) => {
    const dup = await db.prepare('SELECT id, order_no, track_code FROM orders WHERE request_key = ?').bind(requestKey).first<any>();
    if (dup) return { ...dup, duplicate: true }; // kirim ulang tidak membuat order ganda
    await checkArtwork(db, fileKey, u.id);
    const settings = numericSettings(await loadSettings(db));
    const items: Item[] = rule(() => buildItems({ service, qty: b.qty, meter: b.meter, width: b.width }, settings));
    const total = totalOf(items);
    // Order sublim memilih kain (bila SKU kain sudah terdaftar) agar roll bisa direkomendasikan.
    let fabric: string | null = null;
    if (service === 'sub') {
      const fabrics = candidates((await materialData(db)).skus, 'cal', null);
      fabric = optStr(b, 'fabric_sku', 30);
      if (fabric && !fabrics.includes(fabric)) throw bad('Kain tidak dikenal');
      if (!fabric && fabrics.length) throw bad('Pilih bahan kain');
    }
    // Order hanya diterima bila jadwal masih cukup (deadline, atau SLA standar bila kosong).
    const files = rule(() => filesOf(service, items, b.files));
    // Area desain (meter) ditagihkan; area print (film) yang memotong PET film.
    const film = rule(() => printMeter(service === 'sub' ? 'sub' : 'dtf', meterOf(items), filmMeter(service === 'sub' ? 'sub' : 'dtf', meterOf(items), files, settings), b.print_m));
    const capacity = await evaluate(db, await loadSettings(db), service === 'sub' ? 'sub' : 'dtf', film, deadline);
    if (!capacity.fits) throw conflict(capacity.message);

    let customerId: number | null = null;
    let name: string;
    let wa: string;
    if (b.customer_code || type === 'maklon') {
      if (b.customer_code) {
        const cu = await db.prepare('SELECT * FROM customers WHERE code = ?').bind(reqStr(b, 'customer_code', 40)).first<any>();
        if (!cu || cu.status === 'ditolak') throw bad('Pelanggan tidak ditemukan atau dinonaktifkan');
        customerId = cu.id; name = cu.name; wa = cu.wa;
      } else {
        name = reqStr(b, 'name', 150); wa = reqStr(b, 'wa', 40);
        const n = await db.prepare("SELECT COUNT(*) n FROM customers WHERE code LIKE 'BR-%'").first<{ n: number }>();
        const code = `BR-${String(n!.n + 1).padStart(4, '0')}`;
        const r = await db.prepare("INSERT INTO customers (code, name, wa, source, status, kind, created_at) VALUES (?,?,?, 'Customer baru', 'aktif', 'B2B', ?)").bind(code, name, wa, now()).run();
        customerId = r.meta.last_row_id;
      }
    } else {
      name = reqStr(b, 'name', 150); wa = reqStr(b, 'wa', 40);
    }
    const t = now();
    // Order baru dihitung sebagai kunjungan, sehingga customer tetap aktif.
    if (customerId) await db.prepare('UPDATE customers SET last_visit = ? WHERE id = ?').bind(localDay(t), customerId).run();
    const svc = service === 'sub' ? 'sub' : 'dtf';
    const track = newResi();
    const r = await db.prepare(
      `INSERT INTO orders (order_no, track_code, type, service, customer_id, customer_name, wa, source, store, items, meter, total, file_ref, file_key,
         deadline, note, status, stage, created_by, created_at, request_key, fabric_sku, files, film_m) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'bayar', ?,?,?,?,?,?,?)`,
    ).bind('TMP-' + track, track, type, svc, customerId, name, wa, source, source === 'Toko' ? (u.store || optStr(b, 'store', 100) || 'Toko') : null,
      JSON.stringify(items), meterOf(items), total, fileRef, fileKey, deadline, optStr(b, 'note', 500), svc === 'dtf' ? 'dtf' : 'subp', u.code, t, requestKey, fabric, files, film).run();
    const id = r.meta.last_row_id;
    const ymd = localDay(t).slice(2).replace(/-/g, '');
    const orderNo = `SDP-${ymd}-${String(id).padStart(3, '0')}`;
    await db.prepare('UPDATE orders SET order_no = ? WHERE id = ?').bind(orderNo, id).run();
    await audit(db, u.id, 'order_created', 'order', id);
    return { id, order_no: orderNo, track_code: track, total, film };
  });
  return c.json(result, 201);
});

// ---- Cek file oleh Operator: hanya untuk order lama berstatus 'cek' (langkah ini sudah dihapus) ----
orderRoutes.post('/:id/file-check', async (c) => {
  await allow(c, ['op', 'spv'], 'produksi');
  const b = await readJson(c);
  const ok = b.ok === true;
  if (ok && !(Array.isArray(b.checks) && b.checks.length === FILE_CHECKS.length && b.checks.every((x: unknown) => x === true))) throw bad('Centang semua butir, atau tandai tidak layak');
  const issue = ok ? null : reqStr(b, 'issue', 500);
  return c.json(await withOrder(c, intParam(c, 'id'), async (db, o) => {
    if (o.status !== 'cek') throw conflict('Order tidak sedang menunggu cek file');
    await db.prepare('UPDATE orders SET status = ?, issue = ? WHERE id = ?').bind(ok ? 'bayar' : 'revisi', issue, o.id).run();
    const released = ok ? await release(db, o.id) : false;
    await audit(db, c.get('user').id, ok ? 'file_ok' : 'file_rejected', 'order', o.id);
    return { ok: true, released };
  }));
});

orderRoutes.post('/:id/revise', async (c) => {
  await allow(c, ['cs', 'spv'], 'cs');
  const b = await readJson(c);
  const ref = reqStr(b, 'file_ref', 300);
  const key = optStr(b, 'file_key', 200);
  return c.json(await withOrder(c, intParam(c, 'id'), async (db, o) => {
    if (o.status !== 'revisi') throw conflict('Order tidak sedang menunggu revisi');
    await checkArtwork(db, key, c.get('user').id);
    await db.prepare("UPDATE orders SET status = 'cek', file_ref = ?, file_key = ?, issue = NULL WHERE id = ?").bind(ref, key, o.id).run();
    await audit(db, c.get('user').id, 'file_revised', 'order', o.id);
    return { ok: true };
  }));
});

/** Area desain order Moka retail yang ukurannya tidak dikenal (DTF HURUF, DTF CUSTOM), dalam meter. Maklon mengikuti nota (ditagih). */
function designOf(o: any, input: unknown): number {
  if (input === undefined || input === null || input === '') return Number(o.meter);
  if (o.type === 'maklon') throw bad('Area desain maklon mengikuti qty nota Moka. Ubah qty di Moka.');
  const m = Number(input);
  if (!(Number.isFinite(m) && m > 0 && m <= 1000 && Math.abs(Math.round(m * 100) - m * 100) < 1e-6)) throw bad('Area desain diisi meter lebih dari 0, maksimal 2 angka desimal');
  return Math.round(m * 100) / 100;
}

// ---- Ubah order Moka sebelum dicetak: file desain, jumlah file, area desain (retail tanpa ukuran), area print, deadline, customer ----
orderRoutes.post('/:id/complete', async (c) => {
  await allow(c, ['cs', 'spv'], 'cs');
  const b = await readJson(c);
  const ref = reqStr(b, 'file_ref', 300);
  const key = optStr(b, 'file_key', 200);
  const deadline = optStr(b, 'deadline', 16);
  if (deadline && !DEADLINE_RE.test(deadline)) throw bad('Format deadline tidak valid');
  return c.json(await withOrder(c, intParam(c, 'id'), async (db, o) => {
    if (o.source !== 'Moka') throw conflict('Order ini tidak menunggu dilengkapi');
    if (!['bayar', 'antrian'].includes(o.status) || o.started_at) throw conflict('Order sudah diproses');
    await checkArtwork(db, key, c.get('user').id);
    const settings = numericSettings(await loadSettings(db));
    const items = JSON.parse(o.items);
    const files = rule(() => filesOf(o.type === 'maklon' ? 'dtfm' : 'dtfr', items, b.files));
    const meter = designOf(o, b.design_m);
    // Area print: isian CS; bila area desain berubah tanpa isian, area print = area desain (sama dengan isi otomatis Moka).
    const film = b.print_m != null && b.print_m !== '' ? rule(() => printMeter('dtf', meter, filmMeter('dtf', meter, files, settings), b.print_m)) : meter !== Number(o.meter) ? meter : Number(o.film_m ?? o.meter);
    let cust: any = null;
    if (b.customer_code) {
      cust = await db.prepare('SELECT * FROM customers WHERE code = ?').bind(reqStr(b, 'customer_code', 40)).first<any>();
      if (!cust || cust.status === 'ditolak') throw bad('Pelanggan tidak ditemukan atau dinonaktifkan');
    }
    const extra = optStr(b, 'note', 300);
    // Area desain sudah diisi CS: tanda "ukuran belum dikenal" dari isi otomatis Moka dihapus.
    const base = b.design_m != null && b.design_m !== '' ? String(o.note ?? '').replace(' · ' + NO_AREA, '') : o.note;
    await db.prepare(
      'UPDATE orders SET file_ref = ?, file_key = ?, files = ?, meter = ?, film_m = ?, deadline = ?, note = ?, customer_id = ?, customer_name = ?, wa = ? WHERE id = ?',
    ).bind(ref, key, files, meter, film, deadline, extra ? (base ? base + ' · ' : '') + extra : base, cust ? cust.id : o.customer_id, cust ? cust.name : o.customer_name, cust ? cust.wa : o.wa, o.id).run();
    const released = await release(db, o.id);
    await audit(db, c.get('user').id, 'complete', 'order', o.id);
    return { ok: true, released };
  }));
});

orderRoutes.post('/:id/reject', async (c) => {
  await allow(c, ['cs', 'spv'], 'cs');
  const b = await readJson(c);
  const reason = oneOf(b, 'reason', ['Harga tidak cocok', 'Customer batal', 'Deadline tidak terkejar', 'Bahan habis', 'Double input'] as const);
  return c.json(await withOrder(c, intParam(c, 'id'), async (db, o) => {
    if (!['cek', 'revisi', 'bayar'].includes(o.status)) throw conflict('Order sudah masuk produksi dan tidak dapat ditolak');
    await db.prepare("UPDATE orders SET status = 'ditolak' WHERE id = ?").bind(o.id).run();
    await db.prepare("INSERT INTO logs (order_no, type, reason, value, counted, by_user, at) VALUES (?, 'Loss Sales', ?,?,?,?,?)")
      .bind(o.order_no, reason, o.total, reason === 'Double input' ? 0 : 1, c.get('user').code, now()).run();
    await audit(db, c.get('user').id, 'order_rejected', 'order', o.id, { reason });
    return { ok: true, paid: await paidOf(db, o.id) };
  }));
});

// ---- Pembayaran: CS (atau FAT) mengonfirmasi lunas setelah bukti transfer diterima ----
orderRoutes.post('/:id/payments', async (c) => {
  await allow(c, ['cs', 'fat'], 'bayar');
  const b = await readJson(c);
  const amount = reqNum(b, 'amount', 0);
  if (!Number.isInteger(amount)) throw bad('Nominal rupiah harus bilangan bulat');
  const method = oneOf(b, 'method', METHODS);
  const requestKey = reqStr(b, 'request_key', 64);
  const mokaRef = b.moka_ref == null ? '' : String(b.moka_ref).trim().toUpperCase();
  if (mokaRef && !/^[A-Z0-9][A-Z0-9/._-]{0,39}$/.test(mokaRef)) throw bad('Nomor nota Moka maksimal 40 huruf/angka tanpa spasi');
  return c.json(await withOrder(c, intParam(c, 'id'), async (db, o) => {
    if (await db.prepare('SELECT 1 FROM payments WHERE request_key = ?').bind(requestKey).first()) return { ok: true, duplicate: true, released: false };
    if (o.status === 'ditolak') throw conflict('Order sudah ditolak');
    const left = o.total - (await paidOf(db, o.id));
    if (amount > left) throw conflict(`Nominal melebihi sisa tagihan (${left})`);
    await db.prepare('INSERT INTO payments (order_id, amount, method, by_user, at, request_key, moka_ref) VALUES (?,?,?,?,?,?,?)').bind(o.id, amount, method, c.get('user').code, now(), requestKey, mokaRef || null).run();
    if (mokaRef) await db.prepare('UPDATE moka_notes SET payment_id = (SELECT MAX(id) FROM payments WHERE request_key = ?) WHERE payment_no = ? AND payment_id IS NULL').bind(requestKey, mokaRef).run();
    const released = await release(db, o.id);
    await audit(db, c.get('user').id, 'payment_recorded', 'order', o.id, { amount });
    return { ok: true, released };
  }), 201);
});

orderRoutes.post('/:id/priority', async (c) => {
  await allow(c, ['spv'], 'produksi');
  const b = await readJson(c);
  return c.json(await withOrder(c, intParam(c, 'id'), async (db, o) => {
    if (o.status !== 'antrian') throw conflict('Hanya order di antrian yang dapat diprioritaskan');
    await db.prepare('UPDATE orders SET priority = ? WHERE id = ?').bind(b.on ? 1 : 0, o.id).run();
    return { ok: true };
  }));
});

// ---- Produksi ----
orderRoutes.post('/:id/start', async (c) => {
  await allow(c, ['op', 'spv'], 'produksi');
  return c.json(await withOrder(c, intParam(c, 'id'), async (db, o) => {
    if (o.status !== 'antrian') throw conflict('Order tidak berada di antrian');
    if ((await paidOf(db, o.id)) < o.total) throw conflict('Order belum lunas');
    const day = localDay(now(), calendarOf(await loadSettings(db)));
    const qc = await db.prepare('SELECT status FROM qc_reports WHERE machine = ? AND day = ? ORDER BY id DESC LIMIT 1').bind(o.stage, day).first<{ status: string }>();
    // QC pagi tidak menentukan mulai produksi; hanya mesin yang sengaja ditahan leader hari ini yang tidak boleh mulai.
    if (qc?.status === 'tahan') throw conflict('Produksi mesin ini ditahan leader. Perbaiki, lalu kirim QC ulang.');
    if (await db.prepare("SELECT 1 FROM orders WHERE stage = ? AND (status = 'produksi' OR (status = 'curing' AND finished_at IS NULL))").bind(o.stage).first()) throw conflict('Mesin masih mengerjakan order lain');
    const mt = await openMaint(db, o.stage);
    if (mt) throw conflict(`Mesin sedang maintenance (${mt.mt_no}: ${mt.cause}). Tekan Selesai maintenance dulu.`);
    if (o.stage === 'dtf' && !(Number(o.rework_m) > 0) && !(Number(o.film_m ?? o.meter) > 0)) throw conflict('Area print order ini masih 0 m. CS isi area desain di Customer Service Desk (Ubah order Moka).');
    await db.prepare("UPDATE orders SET status = 'produksi', started_at = ? WHERE id = ?").bind(now(), o.id).run();
    await audit(db, c.get('user').id, 'production_start', 'order', o.id, { stage: o.stage });
    return { ok: true, stage: o.stage, warn: o.stage === 'dtf' ? await startWarnings(db) : [] };
  }));
});

orderRoutes.post('/:id/finish', async (c) => {
  await allow(c, ['op', 'spv'], 'produksi');
  const b = await readJson(c);
  return c.json(await withOrder(c, intParam(c, 'id'), async (db, o) => {
    let process: string | null = null;
    if (o.stage === 'subp') {
      if (o.status !== 'produksi') throw conflict('Order tidak sedang dicetak');
    } else if (o.stage === 'dtf') {
      // Selesai cetak lalu curing (finished_at terisi). Status 'curing' tanpa finished_at = order lama yang belum dipotong filmnya.
      if (o.status === 'curing' && o.finished_at) throw conflict('Order sedang curing. Tekan Selesai curing.');
      if (!['produksi', 'curing'].includes(o.status)) throw conflict('Order tidak sedang dicetak di mesin DTF');
    } else {
      if (o.status !== 'produksi') throw conflict('Order tidak sedang dipress');
      const temp = reqNum(b, 'temp', 0);
      const sec = reqNum(b, 'seconds', 0);
      process = `${temp} °C, ${sec} detik`;
    }
    const meter = o.rework_m ?? o.meter;
    // Hasil cetak DTF: FG (semua bagus), reject sebagian (cm area reject), atau reject total.
    // Bagian reject dipindah dari yield ke Reject dan order yang sama kembali ke antrian cetak ulang, tanpa tagihan baru.
    const result = b.result == null ? 'fg' : oneOf(b, 'result', FINISH_RESULTS);
    if (result !== 'fg' && o.stage !== 'dtf') throw bad('Pilihan hasil reject saat selesai cetak hanya untuk DTF');
    let rejectM = 0, reason: string | null = null;
    if (result !== 'fg') {
      reason = reqStr(b, 'reason', 200);
      rejectM = result === 'total' ? meter : round3(cmOf(b.reject_cm, 'Area reject') / 100);
      if (!(rejectM > 0)) throw bad('Isi area reject (cm)');
      if (result === 'partial' && rejectM >= meter - 1e-9) throw bad(`Area reject sebagian harus kurang dari ${round3(meter * 100)} cm. Pilih Reject total bila semua reject.`);
    }
    // DTF tanpa daftar roll: potong otomatis dari roll PET film yang terpasang (yield = area desain, margin cetak = sisanya).
    const manual = Array.isArray(b.materials) && b.materials.length > 0;
    // Printer sublim tanpa daftar roll: potong kertas sublim dari roll terpasang sepanjang meter order.
    const auto = manual ? null : o.stage === 'dtf' ? await consumeLoaded(db, o, c.get('user').code) : o.stage === 'subp' ? await consumeLoadedPaper(db, o, c.get('user').code) : null;
    const rolls = auto ? 1 : await consumeForOrder(db, o, b.materials, c.get('user').code);
    // Press: kertas pelindung terpasang berkurang per meter press (baseline di Master SKU).
    if (o.stage === 'cal') await followMachine(db, 'cal', meter, o.order_no, c.get('user').code);
    const u = c.get('user');
    if (result !== 'fg') {
      const label = result === 'total' ? 'Reject total' : 'Reject sebagian';
      const note = `${label} saat selesai cetak: ${reason} · Customer: ${o.customer_name}`;
      const moved = await reclassify(db, o.order_no, 'Reject', rejectM, note, u.code);
      await db.prepare("INSERT INTO logs (order_no, type, reason, value, counted, by_user, at) VALUES (?, 'Reject', ?, NULL, 0, ?, ?)")
        .bind(o.order_no, `${label} ${round3(rejectM * 100)} cm dari ${round3(meter * 100)} cm, dicetak ulang: ${reason} · Customer: ${o.customer_name}`.slice(0, 500), u.code, now()).run();
      // Order yang sama kembali ke antrian, hanya area reject yang dicetak ulang. Pembayaran tidak berubah.
      await db.prepare("UPDATE orders SET status = 'antrian', approved_at = ?, rework_m = ?, finished_at = ? WHERE id = ?").bind(now(), rejectM, now(), o.id).run();
      await audit(db, u.id, 'production_finish', 'order', o.id, { stage: o.stage, meter, rolls, result, reject_m: rejectM, moved });
      return { ok: true, next: 'cetak_ulang', result, reject_m: rejectM, rolls, film: auto };
    }
    if (o.stage === 'dtf' && o.status === 'produksi') {
      // Hasil aman: lanjut curing. Mesin DTF bebas untuk order berikutnya; Selesai curing baru masuk QC.
      await db.prepare("UPDATE orders SET status = 'curing', finished_at = ? WHERE id = ?").bind(now(), o.id).run();
      await audit(db, u.id, 'production_finish', 'order', o.id, { stage: o.stage, meter, rolls });
      return { ok: true, next: 'curing', rolls, film: auto };
    }
    if (o.stage === 'subp') {
      await db.prepare("UPDATE orders SET status = 'antrian', stage = 'cal' WHERE id = ?").bind(o.id).run();
    } else {
      await db.prepare("UPDATE orders SET status = 'qc', process = ?, finished_at = ? WHERE id = ?").bind(process, now(), o.id).run();
    }
    await audit(db, u.id, 'production_finish', 'order', o.id, { stage: o.stage, meter, rolls });
    return { ok: true, next: o.stage === 'subp' ? 'press' : 'qc', rolls, film: auto };
  }));
});

// Curing DTF selesai: order lanjut ke QC dan kemas.
orderRoutes.post('/:id/cure', async (c) => {
  await allow(c, ['op', 'spv'], 'produksi');
  return c.json(await withOrder(c, intParam(c, 'id'), async (db, o) => {
    if (o.status !== 'curing' || !o.finished_at) throw conflict('Order tidak sedang curing');
    await db.prepare("UPDATE orders SET status = 'qc' WHERE id = ?").bind(o.id).run();
    await audit(db, c.get('user').id, 'curing_done', 'order', o.id);
    return { ok: true, next: 'qc' };
  }));
});

// ---- QC hasil, kemas, serah terima ----
orderRoutes.post('/:id/qc', async (c) => {
  await allow(c, ['op', 'qc', 'spv'], 'qc');
  const b = await readJson(c);
  const pass = b.pass === true;
  return c.json(await withOrder(c, intParam(c, 'id'), async (db, o) => {
    if (o.status !== 'qc') throw conflict('Order tidak sedang menunggu QC');
    const u = c.get('user');
    if (pass) {
      const need = QC_CHECKS[o.service as 'dtf' | 'sub'].length;
      if (!(Array.isArray(b.checks) && b.checks.length === need && b.checks.every((x: unknown) => x === true))) throw bad('Centang semua butir, atau catat reject');
      await db.prepare("UPDATE orders SET status = 'packing', rework_m = NULL, qc_by = ? WHERE id = ?").bind(u.code, o.id).run();
    } else {
      const reject = reqNum(b, 'reject_m', 0);
      const max = o.rework_m ?? o.meter;
      if (reject > max) throw bad(`Meter reject tidak boleh melebihi ${max}`);
      await reclassify(db, o.order_no, 'Reject', reject, 'Tidak lolos QC', u.code);
      await db.prepare("INSERT INTO logs (order_no, type, reason, value, counted, by_user, at) VALUES (?, 'Reject', ?, NULL, 0, ?, ?)")
        .bind(o.order_no, `Tidak lolos QC, ${reject} m dicetak ulang`, u.code, now()).run();
      await db.prepare("UPDATE orders SET status = 'antrian', approved_at = ?, stage = ?, rework_m = ?, qc_by = ? WHERE id = ?")
        .bind(now(), o.service === 'dtf' ? 'dtf' : 'subp', reject, u.code, o.id).run();
    }
    await audit(db, u.id, pass ? 'qc_pass' : 'qc_reject', 'order', o.id);
    return { ok: true };
  }));
});

orderRoutes.post('/:id/pack', async (c) => {
  await allow(c, ['op', 'qc', 'spv'], 'qc');
  return c.json(await withOrder(c, intParam(c, 'id'), async (db, o) => {
    if (o.status !== 'packing') throw conflict('Order belum lolos QC');
    await db.prepare("UPDATE orders SET status = 'siap' WHERE id = ?").bind(o.id).run();
    await audit(db, c.get('user').id, 'packed', 'order', o.id);
    return { ok: true };
  }));
});

orderRoutes.post('/:id/handover', async (c) => {
  await allow(c, ['cs', 'spv', 'gudang'], 'serah');
  const b = await readJson(c);
  const receiver = reqStr(b, 'receiver', 120);
  return c.json(await withOrder(c, intParam(c, 'id'), async (db, o) => {
    if (o.status !== 'siap') throw conflict('Order belum siap kirim');
    // Nomor Goods Issue berurutan per hari: GI-YYMMDD-001.
    const prefix = `GI-${localDay(now(), calendarOf(await loadSettings(db))).slice(2).replace(/-/g, '')}-`;
    const taken = (await db.prepare('SELECT COUNT(*) n FROM orders WHERE gi_no LIKE ?').bind(prefix + '%').first<{ n: number }>())!.n;
    const giNo = prefix + String(taken + 1).padStart(3, '0');
    await db.prepare("UPDATE orders SET status = 'selesai', receiver = ?, handed_at = ?, gi_no = ? WHERE id = ?").bind(receiver, now(), giNo, o.id).run();
    await audit(db, c.get('user').id, 'handover', 'order', o.id, { gi_no: giNo });
    return { ok: true, gi_no: giNo };
  }));
});

void forbidden;
