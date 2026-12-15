// Uji pindahan DTF MANAGE PRO: spreadsheet DTF Pro tiruan (kolom sama dengan aslinya, data rekaan) dibaca oleh Code.gs.
// Jalankan: npm run test:dtfpro
import assert from 'node:assert/strict';
import { loadGas } from './gas-harness.mjs';

const { context: g, props } = loadGas();
const fakeSheet = (rows) => ({ getDataRange: () => ({ getDisplayValues: () => rows.map((r) => r.map((x) => String(x ?? ''))) }) });
const ORDER_HEAD = ['ID Order', 'Waktu Input', 'Nama Pelanggan', 'Panjang (m)', 'Estimasi Mulai', 'Estimasi Selesai', 'Jam Mulai', 'Jam Selesai', 'Waktu Proses', 'Status', 'Alasan Pembatalan', 'Waktu Pembatalan', 'Dibatalkan Oleh', 'Jenis Pesanan', 'ID Request Customer'];
const REQ_HEAD = ['ID Request', 'Waktu Input', 'Nama Customer', 'No WhatsApp', 'Jenis Pesanan', 'Panjang Meter', 'Deadline Customer', 'Catatan Customer', 'Status', 'Pembayaran', 'Status Deadline', 'Catatan CS', 'Diterima Oleh', 'Username CS', 'Waktu Diterima', 'ID Order Produksi', 'ID Loss Sales', 'Alasan Penolakan', 'Ditolak Oleh', 'Waktu Ditolak', 'Disetujui Oleh', 'Waktu Disetujui', 'Detail Item JSON', 'Ringkasan Item', 'Contoh Visual JSON', 'Ringkasan Visual', 'Nama Toko'];
const LOSS_HEAD = ['ID Loss', 'Waktu Input', 'Nama Customer', 'Jenis / Qty DTF', 'Potensi Rupiah', 'Alasan Loss', 'Catatan', 'Diinput Oleh', 'Username', 'Detail Item JSON', 'ID Request Customer'];
const maklon = (cm) => JSON.stringify([{ jenis: 'Custom Maklon', qty: 1, panjangCm: cm, widthCm: 58, heightCm: cm }]);
const req = (id, at, name, jenis, deadline, items, toko) => [id, at, name, '', jenis, '', deadline, 'catatan uji', 'Sudah Cetak', 'LUNAS', '', '', toko, 'csuji', '', '', '', '', '', '', '', '', items, '', '[]', '', toko];
let orders = [
  ORDER_HEAD,
  ['DTF-260812-001', '2026-08-12 12:02:29', 'Pelanggan Lama', '46', '', '', '2026-08-12 13:00:05', '2026-08-12 15:55:29', '', 'Selesai', '', '', '', 'DTF Maklon', ''],
  ['DTF-261210-001', '2026-12-10 09:10:00', 'Sablon Uji', '1,50', '', '', '2026-12-10 09:20:00', '2026-12-10 09:40:00', '', 'Selesai', '', '', '', 'DTF Maklon', 'REQ-261210-001'],
  ['DTF-261210-002', '2026-12-10 10:00:00', 'Ritel Uji', '0,46', '', '', '', '', '', 'Dibatalkan', 'double input', '2026-12-10 10:05:00', 'Admin', 'DTF Retail', 'REQ-261210-002'],
  ['DTF-261211-001', '2026-12-11 08:30:00', 'Antri Uji', '3,2', '', '', '', '', '', 'Antri', '', '', '', 'DTF Maklon', 'REQ-261211-001'],
  ['DTF-261211-002', '2026-12-11 08:40:00', 'Proses Uji', '2', '', '', '2026-12-11 09:00:00', '', '', 'Proses', '', '', '', 'DTF Maklon', 'REQ-261211-002'],
  ['DTF-261211-003', '2026-12-11 09:00:00', 'Toko Pindah', '1', '', '', '', '', '', 'Antri', '', '', '', 'DTF Maklon', 'REQ-261211-003'],
];
const requests = [
  REQ_HEAD,
  req('REQ-261210-001', '2026-12-10 08:55:00', 'Sablon Uji', 'DTF Maklon', '2026-12-10 14:00', maklon(150), 'CS Tigalapankaos BTP'),
  req('REQ-261210-002', '2026-12-10 09:50:00', 'Ritel Uji', 'DTF Retail', '2026-12-11 12:00', JSON.stringify([{ jenis: 'DTF B', qty: 4, panjangCm: 23, widthCm: 20, heightCm: 23 }]), 'CS MAMU Gowa'),
  req('REQ-261211-001', '2026-12-11 08:20:00', 'Antri Uji', 'DTF Maklon', '2026-12-11 16:00', maklon(320), 'CS MAMU Tamalate'),
  req('REQ-261211-002', '2026-12-11 08:35:00', 'Proses Uji', 'DTF Maklon', '', maklon(200), 'Leader MAMU Tamalate'),
  req('REQ-261211-003', '2026-12-11 08:55:00', 'Toko Pindah', 'DTF Maklon', '', maklon(100), 'CS MAMU Gowa'),
];
const loss = [LOSS_HEAD, ['LOSS-260813-001', '2026-08-13 11:01:36', 'Uji Loss', 'DTF Maklon x 500 cm', 'Rp 140.000', 'Antrian terlalu lama', '', 'CS', 'csuji', '[]', '']];
const fake = { getSheetByName: (n) => (n === 'Data Base' ? fakeSheet(orders) : n === 'Customer Orders' ? fakeSheet(requests) : n === 'Loss Sales' ? fakeSheet(loss) : null) };
const own = g.SpreadsheetApp.openById;
g.SpreadsheetApp.openById = (id) => (id === 'DTFPRO-UJI' ? fake : own(id));
g.ScriptApp = { getProjectTriggers: () => [], newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => {} }) }) }), deleteTrigger: () => {} };

assert.throws(() => g.imporDtfPro(), /DTFPRO_SPREADSHEET_ID/);
props.set('DTFPRO_SPREADSHEET_ID', 'DTFPRO-UJI');
props.set('DTFPRO_CUTOVER', 'MAMU Gowa=2026-12-11');
// Pelanggan yang sudah terdaftar dipasangkan dengan nama yang sama.
const db0 = g.makeStore_();
db0.insert('customers', { code: 'BR-0001', name: 'SABLON UJI', wa: '0811', source: 'uji', status: 'aktif', created_at: 1 });

let r = g.imporDtfPro();
assert.equal(r.read, 6);
assert.equal(r.added, 5);
assert.equal(r.skippedCutover, 1, 'toko yang sudah pindah ke Moka tidak ditarik');
assert.equal(r.loss, 1);
console.log('  ok   impor pertama: 5 order + 1 loss sales, 1 order toko pindah dilewati');

const all = () => g.makeStore_().all('orders').filter((o) => o.source === 'DTF Pro');
const by = (no) => all().find((o) => o.order_no === no);
const tz = (s) => Date.parse(s.replace(' ', 'T') + 'Z') - 480 * 60000;
let o = by('DTF-261210-001');
assert.equal(o.status, 'selesai');
assert.equal(o.meter, 1.5);
assert.equal(o.created_at, tz('2026-12-10 08:55:00'), 'dibuat = waktu request customer');
assert.equal(o.approved_at, tz('2026-12-10 09:10:00'), 'disetujui = masuk antrian produksi');
assert.equal(o.started_at, tz('2026-12-10 09:20:00'));
assert.equal(o.finished_at, tz('2026-12-10 09:40:00'));
assert.equal(o.deadline, '2026-12-10 14:00');
assert.equal(o.store, 'Tigalapankaos BTP');
assert.equal(o.customer_name, 'SABLON UJI');
assert.ok(o.customer_id > 0, 'pelanggan terdaftar dipasangkan');
assert.equal(o.total, 1.5 * 23000, 'nilai estimasi maklon = meter x harga DTF');
assert.equal(by('DTF-260812-001').status, 'selesai');
assert.equal(by('DTF-260812-001').meter, 46);
const ret = by('DTF-261210-002');
assert.equal(ret.status, 'ditolak');
assert.equal(ret.issue, 'double input');
assert.equal(ret.type, 'retail');
assert.deepEqual(JSON.parse(ret.items).map((i) => [i.name, i.qty, i.price]), [['DTF B', 4, 17000]]);
assert.equal(by('DTF-261211-001').status, 'antrian');
assert.equal(by('DTF-261211-001').meter, 3.2);
assert.equal(by('DTF-261211-002').status, 'produksi');
assert.equal(by('DTF-261211-002').store, 'MAMU Tamalate');
const packs = g.makeStore_().all('audit_log').filter((a) => a.action === 'pack');
assert.equal(packs.length, 2, 'order selesai ikut statistik tepat waktu');
const lossLog = g.makeStore_().all('logs').find((l) => l.order_no === 'LOSS-260813-001');
assert.equal(lossLog.value, 140000);
assert.equal(lossLog.reason, 'Antrian terlalu lama');
console.log('  ok   kolom terbaca benar (waktu WITA, meter koma, toko, deadline, pelanggan, nilai, batal, retail)');

// Impor ulang tidak dobel.
r = g.imporDtfPro();
assert.equal(r.added, 0); assert.equal(r.updated, 0); assert.equal(r.loss, 0);
assert.equal(all().length, 5);
console.log('  ok   impor ulang tidak membuat data dobel');

// Sinkron: status maju, meter order antri ikut berubah, yang sudah maju di SDPHUB tidak ditimpa mundur.
orders = orders.map((row) => row[0] === 'DTF-261211-001' ? [...row.slice(0, 3), '4', ...row.slice(4)] : row[0] === 'DTF-261211-002' ? [...row.slice(0, 7), '2026-12-11 09:30:00', '', 'Selesai', ...row.slice(10)] : row);
orders.push(['DTF-261211-004', '2026-12-11 10:00:00', 'Baru Uji', '0,8', '', '', '', '', '', 'Antri', '', '', '', 'DTF Maklon', '']);
const db1 = g.makeStore_();
db1.update('orders', db1.find('orders', (x) => x.order_no === 'DTF-261210-001'), { status: 'selesai' });
r = g.sinkronDtfPro();
assert.equal(r.added, 1); assert.equal(r.updated, 2);
assert.equal(by('DTF-261211-001').meter, 4);
assert.equal(by('DTF-261211-002').status, 'selesai');
assert.equal(by('DTF-261211-002').finished_at, tz('2026-12-11 09:30:00'));
assert.equal(by('DTF-261211-004').status, 'antrian');
// DTF Pro pegangan utama (bawaan): perubahan di SDPHUB ditimpa kembali sesuai DTF Pro, dan aksi order ditolak.
const db2 = g.makeStore_();
db2.update('orders', db2.find('orders', (x) => x.order_no === 'DTF-261211-004'), { status: 'qc', started_at: Date.now() });
orders = orders.map((row) => row[0] === 'DTF-261211-004' ? [...row.slice(0, 6), '2026-12-11 10:30:00', '', '', 'Proses', ...row.slice(10)] : row);
r = g.sinkronDtfPro();
assert.equal(by('DTF-261211-004').status, 'produksi');
assert.equal(by('DTF-261211-004').started_at, tz('2026-12-11 10:30:00'));
r = g.sinkronDtfPro();
assert.equal(r.updated, 0, 'tanpa perubahan di DTF Pro tidak ada yang ditulis');
const db4 = g.makeStore_(), spv = db4.find('users', () => true) || { id: 1, code: 'X', role: 'spv' };
assert.throws(() => g.orderAction_({ db: db4, user: { ...spv, role: 'spv' } }, by('DTF-261211-004').id, 'finish', {}), /dikerjakan di DTF Pro/);
console.log('  ok   DTF Pro pegangan utama: SDPHUB mengikuti DTF Pro dan tidak bisa mengubah ordernya');
// Pembayaran order DTF Pro sudah diurus di DTF Pro: tidak ditandai belum lunas di SDPHUB.
const job = g.activeJobs_(g.makeStore_()).find((j) => j.order_no === 'DTF-261211-004');
assert.ok(job && job.paid === true, 'order DTF Pro dianggap lunas di papan kapasitas');
console.log('  ok   order DTF Pro tidak menunggu konfirmasi lunas di SDPHUB');
// DTFPRO_MASTER=0: status hanya maju, pekerjaan di SDPHUB menang.
props.set('DTFPRO_MASTER', '0');
const db5 = g.makeStore_();
db5.update('orders', db5.find('orders', (x) => x.order_no === 'DTF-261211-004'), { status: 'qc' });
r = g.sinkronDtfPro();
assert.equal(by('DTF-261211-004').status, 'qc');
props.delete('DTFPRO_MASTER');
console.log('  ok   DTFPRO_MASTER=0: status tidak pernah mundur');

// Order yang sama sudah masuk dari nota Moka tidak dihitung dua kali.
const db3 = g.makeStore_();
db3.insert('orders', { order_no: 'SDP-261211-099', source: 'Moka', status: 'antrian', service: 'dtf', type: 'maklon', customer_name: 'Kembar Moka', meter: 2.5, total: 0, created_at: tz('2026-12-11 10:50:00'), request_key: 'moka:X' });
orders.push(['DTF-261211-005', '2026-12-11 11:00:00', 'KEMBAR MOKA', '2,5', '', '', '', '', '', 'Antri', '', '', '', 'DTF Maklon', '']);
r = g.sinkronDtfPro();
assert.equal(r.added, 0);
assert.deepEqual([...r.skippedMoka], ['DTF-261211-005 = SDP-261211-099']);
console.log('  ok   order yang sudah ada dari nota Moka dilewati');

// PET film: order DTF Pro yang selesai cetak memotong roll yang terpasang saat itu (termasuk order kemarin yang belum terpotong).
const dbf = g.makeStore_();
dbf.insert('lots', { lot_code: 'UJI-FLM-01', sku_code: 'SDP-DTF-FLM-60', batch: 'UJI-FLM', qty_initial: 3, qty_left: 3, bin: 'A1-01', status: 'tersedia', received_at: 1 });
dbf.insert('film_loads', { lot_code: 'UJI-FLM-01', machine: 'dtf', loaded_by: 'X', loaded_at: tz('2026-12-11 08:00:00') });
r = g.sinkronDtfPro();
const led = () => g.makeStore_().all('stock_ledger').filter((l) => l.lot_code === 'UJI-FLM-01');
assert.equal(r.film.orders, 1, 'hanya order yang selesai setelah roll terpasang');
assert.equal(JSON.stringify(led().map((l) => [l.type, l.qty, l.ref, l.at])), JSON.stringify([['Produksi', -2, 'DTF-261211-002', tz('2026-12-11 09:30:00')]]));
assert.equal(g.makeStore_().find('lots', (x) => x.lot_code === 'UJI-FLM-01').qty_left, 1);
r = g.sinkronDtfPro();
assert.equal(r.film.orders, 0, 'tidak dipotong dua kali');
// Sisa roll kurang dari order: dipotong sampai roll habis, dicatat kurangnya.
orders.push(['DTF-261211-006', '2026-12-11 11:00:00', 'Panjang Uji', '4', '', '', '2026-12-11 11:10:00', '2026-12-11 12:00:00', '', 'Selesai', '', '', '', 'DTF Maklon', '']);
r = g.sinkronDtfPro();
assert.equal(r.film.orders, 1); assert.deepEqual([...r.film.short], ['DTF-261211-006']);
const lotF = g.makeStore_().find('lots', (x) => x.lot_code === 'UJI-FLM-01');
assert.equal(lotF.qty_left, 0); assert.equal(lotF.status, 'habis');
assert.match(led().pop().note, /roll habis \(kurang 3 m\)/);
console.log('  ok   order DTF Pro selesai memotong PET film dari roll terpasang, sekali saja, sampai roll habis');

// Laporan per sumber order memuat DTF Pro.
const rep = g.report_({ orders: all(), payments: [], logs: [], ledger: [], filmSkus: [], meterSkus: [], ready: [], firstOrderAt: tz('2026-08-12 00:00:00') }, 'month', '2026-12-10', Date.now(), g.planConfig_(g.settings_(g.makeStore_())));
const src = (rep.current || rep).sales.source.find((x) => x.key === 'DTF Pro');
assert.ok(src && src.orders >= 1, 'sumber DTF Pro tampil di laporan');
console.log('  ok   laporan per sumber order memuat DTF Pro');
console.log('Semua uji DTF Pro lulus.');
