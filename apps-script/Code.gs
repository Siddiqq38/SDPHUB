/**
 * SDP Print Hub - backend SEMENTARA di Google Spreadsheet (Apps Script).
 * Kontrak API sama dengan server Supabase (src/routes), dan nama sheet serta kolom sama dengan tabel Postgres,
 * sehingga perpindahan nanti cukup menjalankan eksporSupabase() lalu mengosongkan sheetsUrl di public/config.js.
 *
 * Pemasangan: lihat docs/SPREADSHEET.md. Jalankan setup() sekali, lalu buatMaster().
 */

// '#' = kolom angka. Selain itu teks.
var SCHEMA = {
  users: 'id#,code,name,role,store,active#,pass_hash,pass_salt,pass_iter#,must_change_password#,session_epoch#,created_at#',
  sessions: 'id,user_id#,epoch#,created_at#,expires_at#',
  settings: 'key,value',
  role_access: 'role,pages',
  customers: 'id#,code,name,wa,source,status,verified_by,verified_at#,created_at#,kind,category,email,city,address,since,last_visit,visits#,spending#,segment,sales_type,pricing',
  orders: 'id#,order_no,track_code,type,service,customer_id#,customer_name,wa,source,store,items,meter#,total#,file_ref,file_key,deadline,note,status,stage,priority#,issue,rework_m#,process,receiver,created_by,created_at#,approved_at#,started_at#,finished_at#,qc_by,handed_at#,request_key,fabric_sku,pay_term,termin_days#,slot_at#,gi_no,files#,film_m#,moka_ref',
  payments: 'id#,order_id#,amount#,method,by_user,at#,request_key,moka_ref',
  skus: 'code,name,svc,unit,stock#,min_stock#,use_per_m#,machine,kind,reorder_pcs#,pack_qty#',
  stock_ledger: 'id#,sku_code,type,qty#,ref,by_user,at#,lot_code,note,request_key',
  bins: 'code,note,created_at#',
  shift_reports: 'id#,day,shift#,service,note,by_user,at#',
  film_loads: 'id#,lot_code,machine,loaded_by,loaded_at#,unloaded_by,unloaded_at#,result',
  supply_loads: 'id#,lot_code,sku_code,loaded_by,loaded_at#,unloaded_by,unloaded_at#,result',
  moka_notes: 'id#,payment_no,outlet_id,outlet,created_at#,customer,total#,dtf_total#,items,refunded#,payment_id#,synced_at#,paid#',
  lots: 'id#,lot_code,sku_code,batch,qty_initial#,qty_left#,bin,status,supplier,doc_no,received_by,received_at#,putaway_by,putaway_at#,request_key',
  qc_reports: 'id#,machine,day,answers,ng,note,action,photos,status,by_user,at#,approved_by,approved_at#,leader_note',
  logs: 'id#,order_no,type,reason,value#,counted#,by_user,at#',
  files: 'key,kind,file_name,content_type,size_bytes#,uploaded_by#,uploaded_at#,confirmed#,drive_id',
  audit_log: 'id#,at#,user_id#,action,entity,entity_id,detail',
  cc_baselines: 'sku_code,method,tare_g#,ref_qty#,ref_g#,note,updated_by,updated_at#',
  cycle_counts: 'id#,cc_no,scope,status,note,created_by,created_at#,closed_by,closed_at#',
  cycle_lines: 'id#,cc_no,lot_code,sku_code,bin,system_qty#,gross_g#,counted_qty#,variance#,note,counted_by,counted_at#',
  kpi_notes: 'id#,period,start,kpi,note,by_user,at#',
  maintenance: 'id#,mt_no,machine,cause,note,est_min#,started_by,started_at#,ended_by,ended_at#,action,film_cm#,reject_cm#,order_no',
  bookings: 'id#,bk_no,customer_id#,customer_code,customer_name,service,meter#,note,status,created_by,created_at#,expires_at#,closed_by,closed_at#,order_no'
};

var PBKDF2_ITER = 20000;               // tersimpan per akun; server Supabase memverifikasi hash yang sama
var SESSION_TTL_MS = 12 * 3600 * 1000;
var MAX_FILE_BYTES = 8 * 1024 * 1024;  // satu kali kirim lewat Apps Script
var MAX_BIG_BYTES = 50 * 1024 * 1024;  // berkas desain besar: dikirim per potongan
var PART_BYTES = 3 * 1024 * 1024;      // ukuran satu potongan
var MAX_PHOTO_BYTES = 20 * 1024 * 1024; // foto QC dari HP disimpan sesuai aslinya
var PHOTO_TYPES = /^image\/(jpeg|png|webp|heic|heif)$/;

// ---------- Aturan bisnis (harus sama dengan src/domain.ts) ----------
// 'customer': akun customer B2B (kolom store = kode customer); hanya melihat papan kapasitas tanpa nama dan booking slot.
var ROLES = ['master', 'manager', 'spv', 'cs', 'crm', 'store', 'op', 'qc', 'gudang', 'fat', 'customer'];
var GRANTABLE = ['dashboard', 'harian', 'laporan', 'analysis', 'input', 'cs', 'toko', 'pelanggan', 'produksi', 'qc', 'serah', 'bayar', 'stok', 'loss', 'layanan', 'lacak', 'papan', 'cycle', 'booking'];
// 'cekfile' dihapus: CS sudah memfilter desain, file yang masuk operator sudah final.
var ACCESS_DEFAULT = {
  manager: ['dashboard', 'papan', 'harian', 'laporan', 'analysis', 'pelanggan', 'produksi', 'bayar', 'stok', 'cycle', 'loss', 'layanan', 'lacak'],
  spv: ['dashboard', 'papan', 'harian', 'laporan', 'analysis', 'cs', 'produksi', 'qc', 'serah', 'stok', 'cycle', 'loss', 'layanan', 'lacak'],
  cs: ['dashboard', 'papan', 'harian', 'input', 'cs', 'pelanggan', 'bayar', 'produksi', 'serah', 'stok', 'loss', 'layanan', 'lacak'],
  crm: ['pelanggan', 'layanan', 'lacak'],
  store: ['input', 'harian', 'toko', 'layanan', 'lacak'],
  op: ['harian', 'produksi', 'qc', 'stok'],
  qc: ['qc', 'harian', 'produksi'],
  gudang: ['stok', 'cycle', 'serah'],
  fat: ['bayar', 'harian', 'laporan', 'analysis', 'cycle', 'layanan', 'lacak'],
  customer: ['booking']
};
var ORDER_PAGES = ['dashboard', 'laporan', 'input', 'cs', 'toko', 'pelanggan', 'produksi', 'qc', 'serah', 'bayar', 'papan'];
var RETAIL = {
  'DTF Logo': { w: 15, l: 10, p: [6000, 5500, 4500] },
  'DTF A': { w: 21, l: 15, p: [10000, 9000, 7000] },
  'DTF B': { w: 30, l: 21, p: [17000, 16000, 12000] },
  'DTF C': { w: 42, l: 30, p: [25000, 23000, 18000] },
  'DTF D': { w: 59, l: 42, p: [45000, 41000, 32000] }
};
var CANVAS_CM = 58;
var WIDTHS = [['priceSub120', 'Lebar kain sampai 120 cm'], ['priceSub160', 'Lebar kain 121 sampai 160 cm'], ['priceSub180', 'Lebar kain 161 sampai 180 cm']];
var NORM_KEY = { dtf: 'normDtf', subp: 'normSubPrint', cal: 'normPress' };
// Perencanaan kapasitas (sama dengan src/core.ts).
var EXTRA_PHOTOS = ['Bukti tambahan 1', 'Bukti tambahan 2', 'Bukti tambahan 3'];
var SHIFT2_DEFAULT = '16:30';
// normSubPrint dan normPress: estimasi umum (detik per meter) sampai norma aktual diukur; bisa diubah di Pengaturan.
// bookingMin: booking customer hangus bila belum jadi order dalam sekian menit; bookingMax: booking aktif per customer; bookingMaxM: meter per booking.
var PLAN_DEFAULT = { bookingMin: 30, bookingMax: 2, bookingMaxM: 100, capPct: 90, holdMin: 120, finDtf: 30, cureDtf: 10, finSub: 60, normSubPrint: 180, normPress: 120, filmGapCm: 2, filmNameCm: 2, filmNozzleCm: 20, filmQcCm: 10, filmNewCm: 45, filmEndCm: 45 };
// Margin PET film per order DTF: spasi antar file (per file) + ruang tulis nama customer (sekali per order).
// Contoh: order 1 m dengan 3 file = 1 + (3 x 2 + 2) / 100 = 1,08 m film. Bisa diubah di Pengaturan (0 = tidak dipakai).
function filmOf_(service, meter, files, s) {
  if (service !== 'dtf') return meter;
  return round2_(meter + ((s.filmGapCm || 0) * files + (s.filmNameCm || 0)) / 100);
}
var WORK_BLOCKS_DEFAULT = '09:00-12:00,13:00-21:30';
var FILE_CHECK_COUNT = 4;
var QC_CHECK_COUNT = { dtf: 5, sub: 5 };
var CURING = { minC: 130, maxC: 150, minS: 60, maxS: 90 };
// QC pagi: [jumlah butir, [foto wajib]]
var MORNING = { dtf: [8, ['Nozzle check', 'Test print', 'Hasil press']], subp: [4, ['Nozzle check / test print']], cal: [3, ['Hasil press']] };
var MORNING_TEXT = {
  dtf: ['Mesin dan area kerja bersih, aman, serta mesin menyala sesuai prosedur', 'Tinta putih/CMYK, PET film, dan powder adhesive tersedia dan siap digunakan', 'Cleaning sesuai kebutuhan; hasil nozzle check lengkap tanpa garis putus atau hilang', 'Test print file standar: detail, warna, dan gambar sesuai file', 'Curing sesuai parameter; powder meleleh dan menempel merata', 'Press pada kain uji sesuai parameter; hasil transfer rata dan tidak mudah terkelupas', 'Hasil uji press dilaporkan kepada leader; kendala dan tindakan awal dicatat jika ada', 'Seluruh hasil QC sudah diperiksa, bahan cukup, serta mesin dan area aman untuk produksi'],
  subp: ['Mesin dan area bersih dan aman', 'Tinta dan kertas sublim tersedia', 'Nozzle check lengkap', 'Test print sesuai file'],
  cal: ['Mesin dan area bersih dan aman', 'Suhu dan kecepatan sesuai instruksi', 'Hasil transfer pada kain uji rata dan warna sesuai']
};
var SKU_SEED = [
  ['SDP-DTF-FLM-60', 'PET Film DTF 60 cm', 'dtf', 'meter', 'dtf'], ['SDP-DTF-INK-WH', 'Tinta DTF White', 'dtf', 'ml', 'dtf'], ['SDP-DTF-INK-CY', 'Tinta DTF Cyan', 'dtf', 'ml', 'dtf'], ['SDP-DTF-INK-MG', 'Tinta DTF Magenta', 'dtf', 'ml', 'dtf'], ['SDP-DTF-INK-YL', 'Tinta DTF Yellow', 'dtf', 'ml', 'dtf'], ['SDP-DTF-INK-BK', 'Tinta DTF Black', 'dtf', 'ml', 'dtf'], ['SDP-DTF-PWD-01', 'Powder Hot Melt', 'dtf', 'gram', 'dtf'], ['SDP-DTF-CLN-01', 'Cairan Cleaning DTF', 'dtf', 'ml', 'dtf'],
  ['SDP-SUB-PPR-01', 'Kertas Sublim Roll', 'sub', 'meter', 'subp'], ['SDP-SUB-INK-CY', 'Tinta Sublim Cyan', 'sub', 'ml', 'subp'], ['SDP-SUB-INK-MG', 'Tinta Sublim Magenta', 'sub', 'ml', 'subp'], ['SDP-SUB-INK-YL', 'Tinta Sublim Yellow', 'sub', 'ml', 'subp'], ['SDP-SUB-INK-BK', 'Tinta Sublim Black', 'sub', 'ml', 'subp'], ['SDP-SUB-TSU-01', 'Kertas Pelindung Press', 'sub', 'meter', 'cal']
];
// Isi standar per kemasan untuk GR (bisa diubah di Master SKU): PET film 1 roll 100 m, tinta 1 botol 1000 ml.
var PACK_SEED_ = { 'SDP-DTF-FLM-60': 100, 'SDP-DTF-INK-WH': 1000, 'SDP-DTF-INK-CY': 1000, 'SDP-DTF-INK-MG': 1000, 'SDP-DTF-INK-YL': 1000, 'SDP-DTF-INK-BK': 1000, 'SDP-SUB-INK-CY': 1000, 'SDP-SUB-INK-MG': 1000, 'SDP-SUB-INK-YL': 1000, 'SDP-SUB-INK-BK': 1000 };
// SKU barang jadi (fg) dan jasa (svc): nama sama dengan item di Moka (outlet TIGALAPAN GRAFIKA). Bukan bahan baku, tidak dipotong sebagai bahan.
var SKU_FG_SEED = [
  ['SDP-DTF-MKL-CM', 'MAKLON DTF', 'dtf', 'cm', 'dtf', 'svc'],
  ['SDP-DTF-FG-LOGO', 'DTF LOGO', 'dtf', 'pcs', 'dtf', 'fg'],
  ['SDP-DTF-FG-A', 'DTF A', 'dtf', 'pcs', 'dtf', 'fg'],
  ['SDP-DTF-FG-B', 'DTF B', 'dtf', 'pcs', 'dtf', 'fg'],
  ['SDP-DTF-FG-C', 'DTF C', 'dtf', 'pcs', 'dtf', 'fg'],
  ['SDP-DTF-FG-D', 'DTF D', 'dtf', 'pcs', 'dtf', 'fg'],
  ['SDP-SUB-MKL-M', 'MAKLON SUBLIM', 'sub', 'meter', 'subp', 'svc'],
  ['SDP-SUB-FG-PRT', 'SUBLIM PRINT', 'sub', 'meter', 'subp', 'fg'],
  ['SDP-SUB-FG-PRS', 'SUBLIM PRINT + PRESS', 'sub', 'meter', 'cal', 'fg']
];
function isMaterial_(k) { return !k.kind || k.kind === 'rm'; }
// Bin awal: satu rak (A1) dengan 10 bin. Hanya diisi saat Master Bin masih kosong.
var BIN_SEED = ['A1-01', 'A1-02', 'A1-03', 'A1-04', 'A1-05', 'A1-06', 'A1-07', 'A1-08', 'A1-09', 'A1-10'];
var SETTING_SEED = [['priceDtf', '23000'], ['priceSub120', ''], ['priceSub160', ''], ['priceSub180', ''], ['normDtf', '240'], ['normSubPrint', ''], ['normPress', ''], ['prod_blocks', '09:00-12:00,13:00-16:00'], ['closed_weekdays', '0'], ['tz_offset_min', '480']];

// ---------- Lapisan sheet ----------
function columns_(name) {
  return SCHEMA[name].split(',').map(function (c) { return c.charAt(c.length - 1) === '#' ? { n: c.slice(0, -1), num: true } : { n: c, num: false }; });
}
function book_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}
// Teks yang diawali = + - @ diberi apostrof agar tidak dibaca sebagai rumus.
function cell_(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string' && /^[=+\-@']/.test(v)) return "'" + v;
  return v;
}
function widen_(sh, n) { var have = sh.getMaxColumns(); if (have < n) sh.insertColumnsAfter(have, n - have); }
function makeStore_() {
  var cache = {};
  var ss = book_();
  function sheet(name) {
    var sh = ss.getSheetByName(name);
    if (!sh) {
      // Tabel yang ditambahkan versi baru dibuat sendiri, tanpa menjalankan setup() lagi.
      if (['bins', 'lots', 'shift_reports', 'cc_baselines', 'cycle_counts', 'cycle_lines', 'film_loads', 'supply_loads', 'kpi_notes', 'maintenance', 'bookings'].indexOf(name) < 0) throw err_(500, 'Sheet "' + name + '" belum ada. Jalankan setup().');
      sh = ss.insertSheet(name);
      var heads = columns_(name).map(function (c) { return c.n; });
      sh.getRange(1, 1, 1, heads.length).setNumberFormat('@').setValues([heads]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
    return sh;
  }
  var store = {
    all: function (name) {
      if (cache[name]) return cache[name];
      var cols = columns_(name);
      var values = sheet(name).getDataRange().getValues();
      var rows = [];
      for (var i = 1; i < values.length; i++) {
        if (values[i].every(function (x) { return x === ''; })) continue;
        var o = { _row: i + 1 };
        for (var j = 0; j < cols.length; j++) {
          var v = values[i][j];
          o[cols[j].n] = v === '' || v === undefined ? null : cols[j].num ? Number(v) : String(v);
        }
        rows.push(o);
      }
      cache[name] = rows;
      return rows;
    },
    find: function (name, fn) { return store.all(name).filter(fn)[0] || null; },
    filter: function (name, fn) { return store.all(name).filter(fn); },
    insert: function (name, obj) {
      var rows = store.all(name);
      var cols = columns_(name);
      if (cols[0].n === 'id' && cols[0].num && obj.id == null) obj.id = rows.reduce(function (m, r) { return Math.max(m, r.id); }, 0) + 1;
      var sh = sheet(name);
      var at = sh.getLastRow() + 1;
      if (at > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 500); // grid Sheets terbatas (awal 1.000 baris)
      widen_(sh, cols.length);
      sh.getRange(at, 1, 1, cols.length).setNumberFormat('@').setValues([cols.map(function (c) { return cell_(obj[c.n]); })]);
      var rec = { _row: at };
      cols.forEach(function (c) { rec[c.n] = obj[c.n] === undefined ? null : obj[c.n]; });
      rows.push(rec);
      return rec;
    },
    // Banyak baris sekaligus dalam satu kali tulis (impor data lama).
    insertMany: function (name, objs) {
      if (!objs.length) return [];
      var rows = store.all(name), cols = columns_(name), sh = sheet(name);
      var next = cols[0].n === 'id' && cols[0].num ? rows.reduce(function (m, r) { return Math.max(m, r.id); }, 0) : null;
      var at = sh.getLastRow() + 1, last = at + objs.length - 1;
      if (last > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), last - sh.getMaxRows() + 500);
      widen_(sh, cols.length);
      var out = objs.map(function (obj, i) {
        if (next !== null && obj.id == null) obj.id = ++next;
        var rec = { _row: at + i };
        cols.forEach(function (c) { rec[c.n] = obj[c.n] === undefined ? null : obj[c.n]; });
        rows.push(rec);
        return rec;
      });
      sh.getRange(at, 1, objs.length, cols.length).setNumberFormat('@').setValues(objs.map(function (obj) { return cols.map(function (c) { return cell_(obj[c.n]); }); }));
      return out;
    },
    update: function (name, row, patch) {
      var cols = columns_(name);
      Object.keys(patch).forEach(function (k) { row[k] = patch[k]; });
      widen_(sheet(name), cols.length);
      sheet(name).getRange(row._row, 1, 1, cols.length).setNumberFormat('@').setValues([cols.map(function (c) { return cell_(row[c.n]); })]);
    },
    // Tulis ulang blok baris yang berubah dalam satu kali tulis.
    flush: function (name, changed) {
      if (!changed.length) return;
      var cols = columns_(name), sh = sheet(name), byRow = {};
      store.all(name).forEach(function (r) { byRow[r._row] = r; });
      var nums = changed.map(function (r) { return r._row; }), first = Math.min.apply(null, nums), last = Math.max.apply(null, nums);
      widen_(sh, cols.length);
      if (last > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), last - sh.getMaxRows() + 100);
      var values = [];
      for (var n = first; n <= last; n++) values.push(cols.map(function (c) { return byRow[n] ? cell_(byRow[n][c.n]) : ''; }));
      sh.getRange(first, 1, values.length, cols.length).setNumberFormat('@').setValues(values);
    },
    remove: function (name, fn) {
      var sh = sheet(name);
      var nums = store.all(name).filter(fn).map(function (r) { return r._row; }).sort(function (a, b) { return b - a; });
      for (var i = 0; i < nums.length;) {
        var count = 1;
        while (i + count < nums.length && nums[i + count] === nums[i] - count) count++;
        // Baris beku tidak boleh habis: sisakan satu baris kosong di bawah judul.
        if (sh.getMaxRows() - count < 2) sh.insertRowsAfter(sh.getMaxRows(), count);
        sh.deleteRows(nums[i] - count + 1, count);
        i += count;
      }
      delete cache[name];
    }
  };
  return store;
}

// ---------- Kripto: SHA-256 dan PBKDF2 murni JS (hasil sama dengan WebCrypto di server Supabase) ----------
var K_ = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
function sha256Bytes_(bytes) {
  var len = bytes.length, blocks = ((len + 8) >> 6) + 1, w = new Array(blocks * 16).fill(0), i, t;
  for (i = 0; i < len; i++) w[i >> 2] |= (bytes[i] & 255) << (24 - (i % 4) * 8);
  w[len >> 2] |= 0x80 << (24 - (len % 4) * 8);
  w[blocks * 16 - 1] = (len * 8) >>> 0;
  w[blocks * 16 - 2] = Math.floor(len / 0x20000000);
  var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19], m = new Array(64);
  for (var b = 0; b < blocks; b++) {
    for (t = 0; t < 64; t++) {
      if (t < 16) m[t] = w[b * 16 + t] | 0;
      else {
        var x = m[t - 15], y = m[t - 2];
        m[t] = ((((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + m[t - 7] + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)) + m[t - 16]) | 0;
      }
    }
    var a = H[0], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7], bb = H[1];
    for (t = 0; t < 64; t++) {
      var T1 = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K_[t] + m[t]) | 0;
      var T2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & bb) ^ (a & c) ^ (bb & c))) | 0;
      h = g; g = f; f = e; e = (d + T1) | 0; d = c; c = bb; bb = a; a = (T1 + T2) | 0;
    }
    H = [(H[0] + a) | 0, (H[1] + bb) | 0, (H[2] + c) | 0, (H[3] + d) | 0, (H[4] + e) | 0, (H[5] + f) | 0, (H[6] + g) | 0, (H[7] + h) | 0];
  }
  var out = [];
  H.forEach(function (v) { out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255); });
  return out;
}
function utf8_(s) {
  var e = unescape(encodeURIComponent(s)), a = [];
  for (var i = 0; i < e.length; i++) a.push(e.charCodeAt(i));
  return a;
}
function pbkdf2_(password, salt, iter) {
  var key = utf8_(password);
  if (key.length > 64) key = sha256Bytes_(key);
  var ipad = [], opad = [], i;
  for (i = 0; i < 64; i++) { ipad.push((key[i] || 0) ^ 0x36); opad.push((key[i] || 0) ^ 0x5c); }
  function hmac(msg) { return sha256Bytes_(opad.concat(sha256Bytes_(ipad.concat(msg)))); }
  var u = hmac(salt.concat([0, 0, 0, 1])), out = u.slice();
  for (var n = 1; n < iter; n++) { u = hmac(u); for (i = 0; i < 32; i++) out[i] ^= u[i]; }
  return out;
}
var B64_ = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
function b64url_(bytes) {
  var s = '';
  for (var i = 0; i < bytes.length; i += 3) {
    var n = ((bytes[i] & 255) << 16) | ((bytes[i + 1] & 255) << 8) | (bytes[i + 2] & 255), k = bytes.length - i;
    s += B64_[n >> 18] + B64_[(n >> 12) & 63] + (k > 1 ? B64_[(n >> 6) & 63] : '') + (k > 2 ? B64_[n & 63] : '');
  }
  return s;
}
function unb64url_(s) {
  var out = [], buf = 0, bits = 0;
  for (var i = 0; i < s.length; i++) { buf = (buf << 6) | B64_.indexOf(s[i]); bits += 6; if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 255); } }
  return out;
}
// Acak dari UUID acak Google, dipadatkan dengan SHA-256.
function random_(n) { return b64url_(sha256Bytes_(utf8_(Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid())).slice(0, n)); }
function sha_(s) { return b64url_(sha256Bytes_(utf8_(s))); }
function hashPassword_(p) {
  var salt = random_(16);
  return { hash: b64url_(pbkdf2_(p, unb64url_(salt), PBKDF2_ITER)), salt: salt, iter: PBKDF2_ITER };
}
function verifyPassword_(p, u) { return b64url_(pbkdf2_(p, unb64url_(u.pass_salt), u.pass_iter)) === u.pass_hash; }

// ---------- Bantuan ----------
function err_(status, message) { var e = new Error(message); e.status = status; return e; }
function str_(b, k, max) {
  var v = b[k];
  if (typeof v !== 'string' || !v.trim()) throw err_(400, 'Field "' + k + '" wajib diisi');
  if (v.length > (max || 500)) throw err_(400, 'Field "' + k + '" terlalu panjang');
  return v.trim();
}
function opt_(b, k, max) {
  var v = b[k];
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || v.length > (max || 2000)) throw err_(400, 'Field "' + k + '" tidak valid');
  return v.trim() || null;
}
function num_(b, k, allowZero) {
  var v = b[k];
  if (typeof v !== 'number' || !isFinite(v) || (allowZero ? v < 0 : v <= 0)) throw err_(400, 'Field "' + k + '" harus angka lebih dari 0');
  return v;
}
function one_(b, k, list) { if (list.indexOf(b[k]) < 0) throw err_(400, 'Field "' + k + '" harus salah satu dari: ' + list.join(', ')); return b[k]; }
function round2_(n) { return Math.round(n * 100) / 100; }
function passwordProblem_(p) {
  if (typeof p !== 'string' || p.length < 10) return 'Password minimal 10 karakter';
  if (!/[A-Za-z]/.test(p) || !/[0-9]/.test(p)) return 'Password harus berisi huruf dan angka';
  return null;
}
function settings_(db) { var o = {}; db.all('settings').forEach(function (r) { o[r.key] = r.value || ''; }); return o; }
function numeric_(s) {
  var o = {};
  ['priceDtf', 'priceSub120', 'priceSub160', 'priceSub180', 'normDtf', 'normSubPrint', 'normPress'].forEach(function (k) { o[k] = s[k] ? Number(s[k]) : null; });
  Object.keys(PLAN_DEFAULT).forEach(function (k) { o[k] = s[k] ? Number(s[k]) : PLAN_DEFAULT[k]; });
  return o;
}
function overtimeOf_(s) {
  try { var list = JSON.parse(s.overtime || '[]'); return Array.isArray(list) ? list : []; } catch (e) { return []; }
}
function blocksOf_(day, c) {
  if (c.days && c.days[day]) return c.days[day];
  return c.closedWeekdays.indexOf((day + 4) % 7) >= 0 ? [] : c.blocks;
}
// Gabungkan jam lembur ke jam biasa tanpa menghitung dobel.
function withOvertime_(c, overtime) {
  var days = {};
  var min = function (t) { return Number(t.slice(0, 2)) * 60 + Number(t.slice(3)); };
  overtime.forEach(function (o) {
    var index = Date.parse(o.day + 'T00:00:00Z') / 864e5;
    var base = days[index] || blocksOf_(index, c);
    var merged = [];
    base.concat([[min(o.start), min(o.end)]]).map(function (b) { return b.slice(); }).sort(function (x, y) { return x[0] - y[0]; }).forEach(function (b) {
      var tail = merged[merged.length - 1];
      if (tail && b[0] <= tail[1]) tail[1] = Math.max(tail[1], b[1]); else merged.push(b);
    });
    days[index] = merged;
  });
  c.days = days;
  return c;
}
function calendar_(s) {
  var blocks = (s.work_blocks || WORK_BLOCKS_DEFAULT).split(',').map(function (b) {
    return b.split('-').map(function (t) { var p = t.trim().split(':'); return Number(p[0]) * 60 + Number(p[1]); });
  });
  var closed = (s.closed_weekdays === undefined ? '0' : s.closed_weekdays).split(',').filter(String).map(Number);
  return withOvertime_({ offsetMin: Number(s.tz_offset_min || 480), blocks: blocks, closedWeekdays: closed }, overtimeOf_(s));
}
function localDay_(ms, cal) { return new Date(ms + cal.offsetMin * 60000).toISOString().slice(0, 10); }
function addWork_(start, sec, c) {
  var M = 60000, D = 864e5, off = c.offsetMin * M, left = sec * 1000, day = Math.floor((start + off) / D), min = ((start + off) - day * D) / M;
  for (var g = 0; g < 3650; g++, day++, min = 0) {
    var blocks = blocksOf_(day, c);
    for (var i = 0; i < blocks.length; i++) {
      var f = Math.max(min, blocks[i][0]), b = blocks[i][1];
      if (f >= b) continue;
      var av = (b - f) * M;
      if (left <= av) return Math.round(day * D + f * M + left - off);
      left -= av;
    }
  }
  return null;
}
function validBlocks_(v) {
  var previous = '';
  return v.split(',').every(function (block) {
    var m = /^(([01]\d|2[0-3]):[0-5]\d)-(([01]\d|2[0-3]):[0-5]\d)$/.exec(block.trim());
    if (!m || m[1] >= m[3] || m[1] < previous) return false;
    previous = m[3];
    return true;
  });
}
function childFolder_(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}
function pages_(db, role) {
  // Akun customer selalu hanya menu Booking; Hak Akses tidak bisa menambah menu staf.
  if (role === 'customer') return ['booking'];
  var row = db.find('role_access', function (r) { return r.role === role; });
  return (row ? JSON.parse(row.pages) : ACCESS_DEFAULT[role] || []).filter(function (p) { return GRANTABLE.indexOf(p) >= 0; });
}
function allow_(ctx, roles, page) {
  var u = ctx.user;
  if (u.role === 'master') return;
  if (roles.indexOf(u.role) < 0) throw err_(403, 'Tidak punya hak akses');
  if (page && pages_(ctx.db, u.role).indexOf(page) < 0) throw err_(403, 'Menu ini tidak diizinkan untuk peran Anda');
}
function audit_(ctx, action, entity, id, detail) {
  ctx.db.insert('audit_log', { at: Date.now(), user_id: ctx.user ? ctx.user.id : null, action: action, entity: entity || null, entity_id: id == null ? null : String(id), detail: detail ? JSON.stringify(detail).slice(0, 2000) : null });
}

// ---------- Kapasitas produksi (sama dengan src/lib/capacity.ts) ----------
var MACHINE_LIST = ['dtf', 'subp', 'cal'];
var CONFIRMED_ = ['antrian', 'produksi', 'curing'], PENDING_ = ['cek', 'revisi', 'bayar'];
// db diisi: jadwal ikut memperhitungkan maintenance mesin (downtime).
function planConfig_(raw, db) {
  var s = numeric_(raw), cal = calendar_(raw);
  var cfg = { cal: cal, norms: { dtf: s.normDtf, subp: s.normSubPrint, cal: s.normPress }, pct: s.capPct, holdMin: s.holdMin, finDtf: s.finDtf, cureDtf: s.cureDtf || 0, finSub: s.finSub };
  if (db) cfg.down = downWindows_(db.all('maintenance'), Date.now(), cal);
  return cfg;
}
// ---------- Maintenance mesin di jadwal (sama dengan src/lib/capacity.ts) ----------
var OVERDUE_MIN_ = 15;
// Perkiraan selesai maintenance yang masih berjalan: mulai + perkiraan menit (jam efektif), paling cepat 15 menit dari sekarang.
function expectedEnd_(r, now, cal) { return Math.max(addWork_(r.started_at, Math.max(0, Number(r.est_min) || 0) * 60, cal), addWork_(now, OVERDUE_MIN_ * 60, cal)); }
function downWindows_(rows, now, cal) {
  var out = {};
  rows.forEach(function (r) {
    if (MACHINE_LIST.indexOf(r.machine) < 0) return;
    var open = r.ended_at === null || r.ended_at === undefined || r.ended_at === '';
    if (!open && r.ended_at < now - 3 * 864e5) return;
    (out[r.machine] = out[r.machine] || []).push({ start: r.started_at, end: open ? expectedEnd_(r, now, cal) : r.ended_at, open: open });
  });
  return out;
}
function openEnd_(cfg, m) { return ((cfg.down || {})[m] || []).filter(function (w) { return w.open; }).reduce(function (a, w) { return Math.max(a, w.end); }, 0); }
function pausedSince_(cfg, m, from) { return ((cfg.down || {})[m] || []).reduce(function (a, w) { return a + (w.end > from ? effective_(Math.max(w.start, from), w.end, cfg.cal) : 0); }, 0); }
function downIn_(cfg, m, from, to) { return ((cfg.down || {})[m] || []).filter(function (w) { return w.open; }).reduce(function (a, w) { return a + effective_(Math.max(w.start, from), Math.min(w.end, to), cfg.cal); }, 0); }
function activeJobs_(db) {
  var since = Date.now() - 864e5, paid = {};
  db.all('payments').forEach(function (p) { paid[p.order_id] = (paid[p.order_id] || 0) + p.amount; });
  return db.filter('orders', function (o) { return CONFIRMED_.indexOf(o.status) >= 0 || PENDING_.indexOf(o.status) >= 0 || (o.finished_at || 0) >= since; }).map(function (o) {
    return { id: o.id, order_no: o.order_no, service: o.service, status: o.status, stage: o.stage, meter: o.film_m || o.meter, rework_m: o.rework_m, priority: o.priority || 0, approved_at: o.approved_at, started_at: o.started_at, created_at: o.created_at, finished_at: o.finished_at, paid: o.source === 'DTF Pro' || (paid[o.id] || 0) >= o.total, fabric_sku: o.fabric_sku, deadline: o.deadline, customer_name: o.customer_name, slot_at: o.slot_at == null ? null : o.slot_at };
  }).sort(function (a, b) { return a.id - b.id; }).concat(bookingJobs_(db.all('bookings'), Date.now()));
}
// ---------- Booking kapasitas oleh customer (sama dengan src/lib/capacity.ts bookingJobs) ----------
// Booking aktif memakai slot seperti order belum lunas, sampai hangus (expires_at) atau ditautkan ke order.
var BK_ID_ = 1000000;
function bkJobId_(id) { return -(BK_ID_ + id); }
function bkActive_(r, now) { return r.status === 'aktif' && r.expires_at > now; }
function bookingJobs_(rows, now) {
  return rows.filter(function (r) { return bkActive_(r, now); }).map(function (r) {
    return { id: bkJobId_(r.id), order_no: r.bk_no, service: r.service, status: 'booking', stage: r.service === 'dtf' ? 'dtf' : 'subp', meter: Number(r.meter), rework_m: null, priority: 0, approved_at: null, started_at: null, created_at: r.created_at, finished_at: null, paid: false, booking: true, expires_at: r.expires_at, customer_id: r.customer_id, customer_name: r.customer_name, deadline: null, slot_at: null };
  });
}
function effective_(start, end, c) {
  if (end <= start) return 0;
  var M = 60000, D = 864e5, off = c.offsetMin * M, total = 0;
  for (var day = Math.floor((start + off) / D), last = Math.floor((end + off) / D); day <= last; day++) {
    blocksOf_(day, c).forEach(function (b) {
      var s = Math.max(day * D + b[0] * M - off, start), e = Math.min(day * D + b[1] * M - off, end);
      if (e > s) total += e - s;
    });
  }
  return Math.round(total / 1000);
}
function chainOf_(service, stage) { return service === 'dtf' ? ['dtf'] : stage === 'cal' ? ['cal'] : ['subp', 'cal']; }
// Titik urut di antrian: waktu nota dibuat, kecuali sudah digeser (slot_at).
function slotKey_(j) { return j.slot_at == null ? j.created_at : j.slot_at; }
// Curing setelah selesai cetak (finished_at terisi) tidak memakai mesin: operator boleh mencetak order berikutnya.
function curingAfterPrint_(j) { return j.status === 'curing' && !!j.finished_at; }
function isRunning_(j) { return j.status === 'produksi' || (j.status === 'curing' && !j.finished_at); }
// Urutan jadwal: yang berjalan dulu, lalu prioritas SPV, lalu urutan nota. Order belum lunas tetap memakai slot.
function queueOrder_(jobs) {
  return jobs.filter(function (j) { return (CONFIRMED_.indexOf(j.status) >= 0 && !curingAfterPrint_(j)) || PENDING_.indexOf(j.status) >= 0 || j.status === 'booking'; }).sort(function (a, b) {
    return (isRunning_(b) - isRunning_(a)) || b.priority - a.priority || slotKey_(a) - slotKey_(b) || a.id - b.id;
  });
}
function plan_(jobs, now, cfg) {
  var confirmed = queueOrder_(jobs), pending = [];
  // Mesin yang sedang maintenance baru bisa mencetak setelah perkiraan selesai.
  var cursor = { dtf: Math.max(now, openEnd_(cfg, 'dtf')), subp: Math.max(now, openEnd_(cfg, 'subp')), cal: Math.max(now, openEnd_(cfg, 'cal')) }, slots = [], last = {};
  confirmed.concat(pending).forEach(function (j) {
    var meter = j.rework_m == null ? j.meter : j.rework_m, previous = now;
    chainOf_(j.service, j.stage).forEach(function (m) {
      var norm = cfg.norms[m];
      if (!norm) return;
      var running = isRunning_(j) && m === j.stage;
      var start = running ? j.started_at : addWork_(Math.max(cursor[m], previous), 0, cfg.cal);
      // Order yang tertahan karena maintenance di tengah cetak: selesainya bergeser sepanjang downtime.
      var end = running ? Math.max(now, openEnd_(cfg, m), addWork_(start, meter * norm + pausedSince_(cfg, m, start), cfg.cal)) : addWork_(start, (meter * norm * 100) / cfg.pct, cfg.cal);
      cursor[m] = Math.max(cursor[m], end);
      previous = end;
      slots.push({ id: j.id, order_no: j.order_no, machine: m, start: start, end: end, meter: meter, hold: !j.paid });
    });
    last[j.id] = previous;
  });
  return { slots: slots, last: last };
}
function readyFor_(jobs, now, cfg, service, meter) {
  var stage = service === 'dtf' ? 'dtf' : 'subp';
  if (!chainOf_(service, stage).some(function (m) { return cfg.norms[m]; })) return null;
  var probe = { id: -1, order_no: '', service: service, status: 'cek', stage: stage, meter: meter, rework_m: null, priority: 0, approved_at: null, started_at: null, created_at: now, finished_at: null, paid: true };
  var printed = plan_(jobs.concat([probe]), now, cfg).last[-1];
  return addWork_(printed, finMin_(service, cfg) * 60, cfg.cal);
}
function dayStart_(day, cal) { return Date.parse(day + 'T00:00:00Z') - cal.offsetMin * 60000; }
// Batas SLA standar: lunas sebelum 12.00 selesai hari itu, selebihnya hari kerja berikutnya.
function slaDue_(now, cal) {
  var D = 864e5, today = dayStart_(localDay_(now, cal), cal), from = now - today < 12 * 3600000 ? today : today + D;
  for (var i = 0; i < 60; i++, from += D) {
    if (effective_(from, from + D, cal)) {
      var blocks = blocksOf_(Math.floor((from + cal.offsetMin * 60000) / D), cal);
      return from + Math.max.apply(null, blocks.map(function (b) { return b[1]; })) * 60000;
    }
  }
  return from;
}
function days_(jobs, now, cfg) {
  var slots = plan_(jobs, now, cfg).slots, out = [], D = 864e5;
  var round = function (n) { return Math.round(n * 10) / 10; };
  MACHINE_LIST.forEach(function (m) {
    var norm = cfg.norms[m];
    if (!norm) return;
    var perMeter = (norm * 100) / cfg.pct, start = dayStart_(localDay_(now, cfg.cal), cfg.cal);
    for (var n = 0, guard = 0; n < 7 && guard < 60; guard++, start += D) {
      var seconds = effective_(start, start + D, cfg.cal);
      if (!seconds) continue;
      n++;
      var capacity = seconds / perMeter;
      var booked = slots.filter(function (x) { return x.machine === m; }).reduce(function (a, x) { return a + effective_(Math.max(x.start, start), Math.min(x.end, start + D), cfg.cal); }, 0) / perMeter;
      var isToday = start <= now;
      var done = isToday ? jobs.filter(function (j) { return m !== 'subp' && (j.finished_at || 0) >= start && (j.service === 'dtf' ? m === 'dtf' : m === 'cal'); }).reduce(function (a, j) { return a + j.meter; }, 0) : 0;
      var down = downIn_(cfg, m, Math.max(start, now), start + D) / perMeter;
      var free = capacity - booked - done - down;
      if (isToday) free = Math.min(free, effective_(now, start + D, cfg.cal) / perMeter - booked - down);
      out.push({ day: localDay_(start + 1, cfg.cal), machine: m, capacity: round(capacity), booked: round(booked), done: round(done), free: round(Math.max(0, free)) });
    }
  });
  return out;
}
var RUNNING_ = ['produksi', 'curing'];
// Menit setelah cetak sampai siap: curing DTF (tidak memakai mesin) + QC dan kemas.
function finMin_(service, cfg) { return service === 'dtf' ? cfg.finDtf + (cfg.cureDtf || 0) : cfg.finSub; }
function dueOf_(j, cal) { return j.deadline ? deadlineTime_(j.deadline, cal) : slaDue_(j.created_at, cal); }
function finishOf_(j, last, cfg) { return addWork_(last[j.id], finMin_(j.service, cfg) * 60, cfg.cal); }
// Usulan memajukan order yang diperkirakan melewati batasnya di depan order belum mulai yang batasnya masih longgar.
function suggestShifts_(jobs, now, cfg, limit) {
  limit = limit || 5;
  var base = plan_(jobs, now, cfg);
  var queue = queueOrder_(jobs).filter(function (j) { return RUNNING_.indexOf(j.status) < 0 && base.last[j.id] !== undefined; });
  var finish0 = {};
  queue.forEach(function (j) { finish0[j.id] = finishOf_(j, base.last, cfg); });
  // Booking belum punya batas selesai: tidak diusulkan maju dan tidak dihitung dirugikan.
  var late = queue.filter(function (j) { return !j.booking && finish0[j.id] > dueOf_(j, cfg.cal); }).sort(function (a, b) { return dueOf_(a, cfg.cal) - dueOf_(b, cfg.cal); });
  var out = [];
  late.slice(0, limit).forEach(function (L) {
    var idx = queue.findIndex(function (j) { return j.id === L.id; });
    for (var p = idx - 1; p >= 0; p--) {
      var K = queue[p];
      if (K.priority > L.priority) break;
      var trial = jobs.map(function (j) { return j.id === L.id ? Object.assign({}, j, { slot_at: slotKey_(K) - 1 }) : j; });
      var t = plan_(trial, now, cfg);
      var fin = function (j) { return finishOf_(j, t.last, cfg); };
      if (fin(L) > dueOf_(L, cfg.cal)) continue;
      var harmed = queue.some(function (j) { return j.id !== L.id && !j.booking && finish0[j.id] <= dueOf_(j, cfg.cal) && fin(j) > dueOf_(j, cfg.cal); });
      if (harmed) continue;
      out.push({
        id: L.id, order_no: L.order_no, meter: L.rework_m == null ? L.meter : L.rework_m, due: dueOf_(L, cfg.cal), before: K.id, before_no: K.order_no, finish_now: finish0[L.id], finish_after: fin(L),
        moved: queue.slice(p, idx).map(function (j) { return { id: j.id, order_no: j.order_no, meter: j.rework_m == null ? j.meter : j.rework_m, due: dueOf_(j, cfg.cal), finish_now: finish0[j.id], finish_after: fin(j) }; })
      });
      break;
    }
  });
  return out;
}
// Papan kapasitas: per mesin dan hari kerja, kotak berurutan dari yang sudah selesai sampai sisa kosong.
function closing_(start, cal) {
  var D = 864e5, blocks = blocksOf_(Math.floor((start + cal.offsetMin * 60000) / D), cal);
  return start + Math.max.apply(null, blocks.map(function (b) { return b[1]; })) * 60000;
}
function board_(jobs, now, cfg, count) {
  count = count || 7;
  var pl = plan_(jobs, now, cfg), slots = pl.slots, last = pl.last, D = 864e5, byId = {}, out = [];
  jobs.forEach(function (j) { byId[j.id] = j; });
  var round = function (n) { return Math.round(n * 10) / 10; };
  var lateIds = {};
  jobs.forEach(function (j) { if (!j.booking && RUNNING_.indexOf(j.status) < 0 && last[j.id] !== undefined && finishOf_(j, last, cfg) > dueOf_(j, cfg.cal)) lateIds[j.id] = true; });
  MACHINE_LIST.forEach(function (m) {
    var norm = cfg.norms[m];
    if (!norm) return;
    var perMeter = (norm * 100) / cfg.pct, start = dayStart_(localDay_(now, cfg.cal), cfg.cal);
    for (var n = 0, guard = 0; n < count && guard < 60; guard++, start += D) {
      var seconds = effective_(start, start + D, cfg.cal);
      if (!seconds) continue;
      n++;
      var capacity = seconds / perMeter, isToday = start <= now, segs = [], doneM = 0, booked = 0, open = addWork_(start, 0, cfg.cal), lastEnd = open;
      if (isToday) {
        doneM = jobs.filter(function (j) { return m !== 'subp' && (j.finished_at || 0) >= start && (j.service === 'dtf' ? m === 'dtf' : m === 'cal'); }).reduce(function (a, j) { return a + j.meter; }, 0);
        if (doneM > 0) segs.push({ kind: 'done', meter: round(doneM) });
      }
      // Maintenance yang sedang berjalan memakan jam mesin hari ini (dan hari berikutnya bila perkiraannya panjang).
      var downM = downIn_(cfg, m, Math.max(start, now), start + D) / perMeter;
      if (downM >= 0.05) {
        var w = cfg.down[m].filter(function (x) { return x.open; })[0];
        segs.push({ kind: 'down', meter: round(downM), start: Math.max(w.start, start), end: Math.min(w.end, start + D) });
      }
      slots.filter(function (x) { return x.machine === m && x.end > start && x.start < start + D; }).sort(function (a, b) { return a.start - b.start; }).forEach(function (sl) {
        var meter = effective_(Math.max(sl.start, start), Math.min(sl.end, start + D), cfg.cal) / perMeter;
        if (meter < 0.05) return;
        var j = byId[sl.id], kind = j.booking ? 'book' : RUNNING_.indexOf(j.status) >= 0 && j.stage === m ? 'run' : lateIds[j.id] ? 'late' : 'sch';
        var from = Math.max(sl.start, start), to = Math.min(sl.end, start + D);
        var seg = { kind: kind, meter: round(meter), order_no: j.order_no, customer: j.customer_name, due: j.booking ? null : dueOf_(j, cfg.cal), unpaid: !j.paid && !j.booking, start: from, end: to };
        if (j.booking) { seg.expires = j.expires_at; seg.cust = j.customer_id; }
        segs.push(seg);
        booked += meter;
        lastEnd = Math.max(lastEnd, to);
      });
      var free = capacity - doneM - booked - downM, lost = 0;
      if (isToday) {
        var fr = Math.max(0, Math.min(free, effective_(now, start + D, cfg.cal) / perMeter - booked - downM));
        lost = free - fr;
        free = fr;
      }
      if (free > 0.05) segs.push({ kind: 'free', meter: round(free), start: Math.max(lastEnd, isToday ? now : open), end: closing_(start, cfg.cal) });
      if (lost > 0.5) segs.push({ kind: 'lost', meter: round(lost), start: open, end: now });
      out.push({ day: localDay_(start + 1, cfg.cal), machine: m, today: isToday, capacity: round(capacity), free: round(Math.max(0, free)), segs: segs });
    }
  });
  return out;
}
function suggestDeadline_(ready, cal) {
  var step = 30 * 60000, t = Math.ceil((ready + 15 * 60000) / step) * step + cal.offsetMin * 60000;
  return new Date(t).toISOString().slice(0, 16).replace('T', ' ');
}
function deadlineTime_(d, cal) { return Date.parse(d.slice(0, 10) + 'T' + (d.slice(11) || '23:59') + ':00Z') - cal.offsetMin * 60000; }
function showTime_(ms, cal) { var s = new Date(ms + cal.offsetMin * 60000).toISOString(); return s.slice(8, 10) + '/' + s.slice(5, 7) + ' ' + s.slice(11, 16).replace(':', '.'); }
function evaluate_(db, raw, service, meter, deadline) {
  var cfg = planConfig_(raw, db), t = Date.now();
  var ready = readyFor_(activeJobs_(db), t, cfg, service, meter);
  var target = deadline ? deadlineTime_(deadline, cfg.cal) : slaDue_(t, cfg.cal);
  var fits = ready === null || ready <= target;
  return { ready: ready, target: target, fits: fits, byDeadline: !!deadline, suggest: ready === null ? null : suggestDeadline_(ready, cfg.cal),
    message: fits ? '' : 'Kapasitas tidak cukup untuk ' + (deadline ? 'deadline' : 'SLA standar') + ' ' + showTime_(target, cfg.cal) + '. Paling cepat selesai ' + showTime_(ready, cfg.cal) + '.' };
}
// Jumlah file desain dalam satu order (untuk spasi antar file). Kosong: maklon 1, retail = jumlah ukuran.
function filesOf_(b, items) {
  if (b.files === undefined || b.files === null || b.files === '') return b.service === 'dtfr' ? items.length : 1;
  var n = Number(b.files);
  if (!(n >= 1 && n <= 1000 && n % 1 === 0)) throw err_(400, 'Jumlah file harus bilangan bulat 1 sampai 1000');
  return n;
}
function quote_(db, b) {
  var service = one_(b, 'service', ['dtfr', 'dtfm', 'sub']), deadline = deadline_(b), raw = settings_(db);
  var items = buildItems_(b, numeric_(raw));
  var meter = round2_(items.reduce(function (a, i) { return a + i.meter; }, 0));
  var total = Math.round(items.reduce(function (a, i) { return a + i.price * i.qty; }, 0));
  var svc = service === 'sub' ? 'sub' : 'dtf', files = filesOf_(b, items), auto = filmOf_(svc, meter, files, numeric_(raw)), film = printOf_(svc, meter, auto, b.print_m);
  return { raw: raw, meter: meter, files: files, film: film, auto: auto, total: total, result: evaluate_(db, raw, svc, film, deadline) };
}
function capacityRoute_(ctx, action, b) {
  var db = ctx.db, u = ctx.user;
  if (action === 'check') {
    allow_(ctx, ['cs', 'store'], 'input');
    var q = quote_(db, b), data = { meter: q.meter, files: q.files, film: q.film, filmAuto: q.auto, total: q.total };
    Object.keys(q.result).forEach(function (k) { data[k] = q.result[k]; });
    var plan = materialPlan_(db), fab = typeof b.fabric_sku === 'string' ? b.fabric_sku : null;
    data.materials = (b.service === 'sub' ? ['subp', 'cal'] : ['dtf']).map(function (stage) { return { stage: stage, need: q.film, free: freeOf_(candidates_(plan.skus, stage, fab), plan.lots, plan.booked) }; });
    return { status: 200, data: data };
  }
  if (action === 'loss') {
    allow_(ctx, ['cs', 'store'], 'input');
    var name = str_(b, 'name', 150), x = quote_(db, b);
    if (x.result.fits) throw err_(400, 'Kapasitas masih tersedia; loss sales kapasitas hanya dicatat bila penuh');
    var cal = calendar_(x.raw);
    db.insert('logs', { order_no: '-', type: 'Loss Sales', reason: 'Kapasitas penuh: ' + name + ', ' + x.meter + ' m, target ' + showTime_(x.result.target, cal) + ', tersedia ' + showTime_(x.result.ready, cal), value: x.total, counted: 1, by_user: u.code, at: Date.now() });
    audit_(ctx, 'capacity_loss', 'log', null, { meter: x.meter, total: x.total });
    return { status: 201, data: { ok: true } };
  }
  if (action === 'shift') {
    allow_(ctx, ['cs', 'spv'], 'papan');
    var sid = Number(b.order_id), before = Number(b.before_id);
    if (sid % 1 !== 0 || before % 1 !== 0 || !isFinite(sid) || !isFinite(before)) throw err_(400, 'Usulan tidak valid');
    var sraw = settings_(db), scfg = planConfig_(sraw, db), sjobs = activeJobs_(db);
    var hit = suggestShifts_(sjobs, Date.now(), scfg, 50).filter(function (x) { return x.id === sid && x.before === before; })[0];
    if (!hit) throw err_(409, 'Usulan sudah tidak berlaku. Muat ulang papan kapasitas.');
    var K = sjobs.filter(function (j) { return j.id === before; })[0], target = db.find('orders', function (x) { return x.id === sid; });
    db.update('orders', target, { slot_at: slotKey_(K) - 1 });
    var scal = scfg.cal;
    var why = hit.order_no + ' (' + hit.meter + ' m, batas ' + showTime_(hit.due, scal) + ') dimajukan di depan ' + hit.moved.map(function (m) { return m.order_no + ' (' + m.meter + ' m, batas ' + showTime_(m.due, scal) + ')'; }).join(', ') + '. Selesai ' + showTime_(hit.finish_now, scal) + ' menjadi ' + showTime_(hit.finish_after, scal);
    db.insert('logs', { order_no: hit.order_no, type: 'Geser Slot', reason: why, value: null, counted: 0, by_user: u.code, at: Date.now() });
    audit_(ctx, 'slot_shifted', 'order', sid, { before: before });
    return { status: 200, data: { ok: true } };
  }
  allow_(ctx, ['spv'], 'produksi');
  var day = str_(b, 'day', 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || isNaN(Date.parse(day + 'T00:00:00Z'))) throw err_(400, 'Tanggal tidak valid');
  var settings = settings_(db), today = localDay_(Date.now(), calendar_(settings));
  var list = overtimeOf_(settings).filter(function (o) { return o.day >= today; });
  if (b.remove === true) list = list.filter(function (o) { return o.day !== day; });
  else {
    var start = str_(b, 'start', 5), end = str_(b, 'end', 5), reason = str_(b, 'reason', 200), time = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!time.test(start) || !time.test(end) || start >= end) throw err_(400, 'Jam lembur tidak valid');
    if (day < today) throw err_(400, 'Tanggal lembur sudah lewat');
    list.push({ day: day, start: start, end: end, reason: reason, by: u.code });
    if (list.length > 60) throw err_(400, 'Terlalu banyak jadwal lembur');
  }
  var row = db.find('settings', function (r) { return r.key === 'overtime'; });
  if (row) db.update('settings', row, { value: JSON.stringify(list) }); else db.insert('settings', { key: 'overtime', value: JSON.stringify(list) });
  audit_(ctx, b.remove === true ? 'overtime_removed' : 'overtime_added', 'settings', day, b);
  return { status: 200, data: { ok: true } };
}

// ---------- Rekomendasi dan booking roll (sama dengan src/lib/materials.ts) ----------
var PACKAGE_SKUS = ['SDP-SUB-TSU-01'];
function candidates_(skus, stage, fabric) {
  var list = skus.filter(function (k) { return isMaterial_(k) && k.machine === stage && k.unit === 'meter' && PACKAGE_SKUS.indexOf(k.code) < 0; }).map(function (k) { return k.code; });
  return stage === 'cal' && fabric && list.indexOf(fabric) >= 0 ? [fabric] : list;
}
function allocate_(jobs, lots, skus, now, holdMin) {
  var left = {};
  var usable = lots.filter(function (l) { return l.status === 'tersedia' && l.qty_left > 0; });
  usable.forEach(function (l) { left[l.lot_code] = l.qty_left; });
  usable.sort(function (a, b) { return a.received_at - b.received_at || (a.lot_code < b.lot_code ? -1 : 1); });
  // Curing setelah selesai cetak: film sudah dipotong, tidak perlu booking roll.
  var confirmed = jobs.filter(function (j) { return CONFIRMED_.indexOf(j.status) >= 0 && !curingAfterPrint_(j); }).sort(function (a, b) {
    return (b.status !== 'antrian') - (a.status !== 'antrian') || b.priority - a.priority || (a.approved_at || 0) - (b.approved_at || 0) || a.id - b.id;
  });
  var pending = jobs.filter(function (j) { return PENDING_.indexOf(j.status) >= 0 && (j.paid || now - j.created_at < holdMin * 60000); }).sort(function (a, b) { return a.created_at - b.created_at || a.id - b.id; });
  var needs = [], booked = {};
  confirmed.concat(pending).forEach(function (j) {
    chainOf_(j.service, j.stage).forEach(function (stage) {
      var codes = candidates_(skus, stage, j.fabric_sku);
      var need = j.rework_m == null ? j.meter : j.rework_m;
      var open = usable.filter(function (l) { return codes.indexOf(l.sku_code) >= 0 && left[l.lot_code] > 0; })
        .sort(function (a, b) { return (left[b.lot_code] < b.qty_initial) - (left[a.lot_code] < a.qty_initial); });
      var single = open.filter(function (l) { return left[l.lot_code] >= need; })[0];
      var rest = need, picks = [];
      (single ? [single] : open).forEach(function (l) {
        if (rest <= 0) return;
        var take = round3_(Math.min(rest, left[l.lot_code]));
        left[l.lot_code] = round3_(left[l.lot_code] - take);
        rest = round3_(rest - take);
        picks.push({ lot: l.lot_code, sku: l.sku_code, bin: l.bin, take: take });
        booked[l.sku_code] = round3_((booked[l.sku_code] || 0) + take);
      });
      needs.push({ id: j.id, stage: stage, need: need, short: Math.max(0, rest), picks: picks });
    });
  });
  return { needs: needs, booked: booked };
}
function freeOf_(codes, lots, booked) {
  var onRack = lots.filter(function (l) { return l.status === 'tersedia' && codes.indexOf(l.sku_code) >= 0; }).reduce(function (a, l) { return a + l.qty_left; }, 0);
  return Math.max(0, round3_(onRack - codes.reduce(function (a, c) { return a + (booked[c] || 0); }, 0)));
}
function materialPlan_(db) {
  var skus = db.all('skus').filter(isMaterial_).map(function (k) { return { code: k.code, name: k.name, machine: k.machine, unit: k.unit }; }).sort(function (a, b) { return a.code < b.code ? -1 : 1; });
  var lots = db.all('lots').filter(function (l) { return l.status === 'tersedia'; });
  var out = allocate_(activeJobs_(db), lots, skus, Date.now(), planConfig_(settings_(db)).holdMin);
  out.skus = skus; out.lots = lots;
  return out;
}
function partsOf_(b) {
  var parts = USAGE_.map(function (p) { return { label: p[1], qty: amount_(b[p[0]] === undefined || b[p[0]] === null ? 0 : b[p[0]], p[1]) }; }).filter(function (p) { return p.qty > 0; });
  if (!parts.length) throw err_(400, 'Isi minimal satu jumlah pemakaian');
  var note = opt_(b, 'note', 300);
  if (!note && parts.some(function (p) { return ['Reject', 'Refund', 'Waste'].indexOf(p.label) >= 0; })) throw err_(400, 'Isi keterangan untuk reject, refund, atau waste');
  return { parts: parts, note: note };
}
function lotByCode_(db, code) { var l = db.find('lots', function (x) { return x.lot_code === code; }); if (!l) throw err_(404, 'Roll / lot tidak ditemukan'); return l; }
function totalParts_(lot, parts) {
  var total = round3_(parts.reduce(function (a, p) { return a + p.qty; }, 0));
  if (total > lot.qty_left + 1e-9) throw err_(409, 'Pemakaian ' + total + ' melebihi sisa ' + lot.lot_code + ' (' + lot.qty_left + ')');
  return total;
}
function consume_(ctx, lot, parts, ref, note, key, at) {
  var db = ctx.db, left = round3_(lot.qty_left - totalParts_(lot, parts));
  parts.forEach(function (p) { db.insert('stock_ledger', { sku_code: lot.sku_code, lot_code: lot.lot_code, type: p.label, qty: -p.qty, ref: ref, note: note, by_user: ctx.user.code, at: at || Date.now(), request_key: key || null }); });
  db.update('lots', lot, { qty_left: left, status: left > 0 ? 'tersedia' : 'habis' });
  recount_(db, lot.sku_code);
  // PET film terpotong: tinta dan powder yang terpasang ikut berkurang sesuai baseline per meter.
  var meters = round3_(parts.filter(function (p) { return p.label !== NO_INK_; }).reduce(function (a, p) { return a + p.qty; }, 0));
  if (meters > 0) {
    var fk = db.find('skus', function (x) { return x.code === lot.sku_code; });
    ['dtf', 'subp'].forEach(function (m) { if (fk && candidates_([fk], m, null).length) followMachine_(ctx, m, meters, ref); });
  }
  return left;
}
// Hasil cetak yang ternyata reject atau refund: pindahkan dari Produksi. Stok roll tidak berubah.
function reclassPlan_(db, orderNo, meter) {
  var groups = {}, list = [];
  db.filter('stock_ledger', function (l) { return l.ref === orderNo && l.type === 'Produksi'; }).forEach(function (l) {
    if (!groups[l.lot_code]) { groups[l.lot_code] = { lot: l.lot_code, sku: l.sku_code, q: 0, last: 0 }; list.push(groups[l.lot_code]); }
    groups[l.lot_code].q += -l.qty; groups[l.lot_code].last = Math.max(groups[l.lot_code].last, l.id);
  });
  var rest = meter, plan = [];
  list.sort(function (a, b) { return b.last - a.last; }).forEach(function (g) {
    var take = round3_(Math.min(rest, g.q));
    if (take <= 0 || rest <= 0) return;
    plan.push({ lot: g.lot, sku: g.sku, take: take }); rest = round3_(rest - take);
  });
  return { plan: plan, moved: round3_(meter - rest) };
}
function reclassify_(ctx, orderNo, type, meter, reason) {
  var db = ctx.db, p = reclassPlan_(db, orderNo, meter);
  p.plan.forEach(function (x) {
    [['Produksi', x.take, 'Dipindahkan ke ' + type], [type, -x.take, reason]].forEach(function (e) {
      db.insert('stock_ledger', { sku_code: x.sku, lot_code: x.lot, type: e[0], qty: e[1], ref: orderNo, note: e[2], by_user: ctx.user.code, at: Date.now(), request_key: null });
    });
  });
  return p.moved;
}

// Wajib diisi bila bahannya ada di rak. Semua baris diperiksa dulu, baru ditulis (spreadsheet tidak punya rollback).
function consumeForOrder_(ctx, o, input) {
  var db = ctx.db, plan = materialPlan_(db), codes = candidates_(plan.skus, o.stage, o.fabric_sku);
  var list = input === undefined || input === null ? [] : input;
  if (!Array.isArray(list) || list.length > 5) throw err_(400, 'Daftar bahan tidak valid');
  if (!list.length) {
    if (plan.lots.some(function (l) { return codes.indexOf(l.sku_code) >= 0; })) throw err_(400, 'Catat roll yang dipakai untuk order ini');
    return 0;
  }
  var need = plan.needs.filter(function (n) { return n.id === o.id && n.stage === o.stage; })[0];
  var recommended = need ? need.picks.map(function (p) { return p.lot; }) : [], seen = {};
  var ready = list.map(function (m) {
    var code = str_(m, 'lot', 40);
    if (seen[code]) throw err_(400, 'Satu roll cukup diisi satu baris');
    seen[code] = true;
    var p = partsOf_(m), lot = lotByCode_(db, code);
    if (lot.status !== 'tersedia') throw err_(409, 'Roll ' + code + ' tidak tersedia');
    if (codes.indexOf(lot.sku_code) < 0) throw err_(400, 'Roll ' + code + ' bukan bahan untuk tahap ini');
    if (!p.note && recommended.length && recommended.indexOf(code) < 0) throw err_(400, code + ' di luar rekomendasi. Isi alasan penggantian');
    totalParts_(lot, p.parts);
    return { lot: lot, parts: p.parts, note: p.note };
  });
  ready.forEach(function (r) { consume_(ctx, r.lot, r.parts, o.order_no, r.note, null); });
  return ready.length;
}

// ---------- PET film DTF: loading, kegiatan harian, potong otomatis, laporan per batch (sama dengan src/routes/film.ts dan src/lib/film.ts) ----------
var FILM_ACTIVITY_ = { nozzle: ['Cek nozzle', 'filmNozzleCm'], qc: ['Test print QC', 'filmQcCm'], newfilm: ['Test PET film baru', 'filmNewCm'], testprint: ['Test print', null], reject: ['Reject', null] };
var FILM_GROUPS_ = { yield: ['Produksi'], internal: ['Cek nozzle', 'Test print QC', 'Test PET film baru', 'Margin akhir roll', 'Margin cetak', 'Test print', 'Test maintenance'], reject: ['Reject', 'Refund', 'Waste'], selisih: ['Habis', 'Opname', 'Cycle Count', 'Adjustment'] };
// Koreksi stok (bukan pemakaian): tidak dihitung sebagai terpakai, masuk kelompok selisih.
var SELISIH_TYPES_ = ['Cycle Count', 'Opname', 'Adjustment'];
function printOf_(service, meter, computed, input) {
  if (input === undefined || input === null || input === '') return computed;
  if (service !== 'dtf') throw err_(400, 'Area print hanya untuk DTF');
  var m = Number(input);
  if (!(isFinite(m) && Math.abs(Math.round(m * 100) - m * 100) < 1e-6)) throw err_(400, 'Area print diisi meter, maksimal 2 angka desimal');
  if (m < meter - 1e-9) throw err_(400, 'Area print tidak boleh lebih kecil dari area desain');
  if (m > meter * 2 + 1) throw err_(400, 'Area print terlalu besar dibanding area desain');
  return round2_(m);
}
function filmCm_(v, label) {
  if (typeof v !== 'number' || !isFinite(v) || v <= 0 || v > 100000 || Math.abs(Math.round(v * 10) - v * 10) > 1e-6) throw err_(400, label + ' diisi cm lebih dari 0, maksimal 1 angka desimal');
  return v;
}
function filmSkus_(db) { return candidates_(db.all('skus'), 'dtf', null); }
function loadedRoll_(db, close) {
  var open = db.filter('film_loads', function (x) { return x.machine === 'dtf' && x.unloaded_at == null; });
  var row = open[open.length - 1];
  if (!row) return null;
  var lot = db.find('lots', function (x) { return x.lot_code === row.lot_code; });
  if (!lot || lot.status !== 'tersedia') {
    if (close) db.update('film_loads', row, { unloaded_at: Date.now(), unloaded_by: 'sistem', result: 'habis' });
    return null;
  }
  return { load: row, lot: lot };
}
function rollsOf_(lots, loaded) {
  return lots.map(function (l) {
    var same = lots.filter(function (x) { return x.batch === l.batch && x.sku_code === l.sku_code; }).length;
    var state = l.lot_code === loaded ? 'terpasang' : l.status === 'menunggu' ? 'menunggu' : l.qty_left >= l.qty_initial - 1e-9 ? 'utuh' : 'sebagian';
    return { lot: l.lot_code, sku: l.sku_code, batch: l.batch, no: l.lot_code.slice(l.batch.length + 1), left: l.qty_left || 0, initial: l.qty_initial, bin: l.bin, state: state, inBatch: same };
  });
}
function filmState_(db, dayStart) {
  var r = loadedRoll_(db, false), s = numeric_(settings_(db)), today = {};
  db.filter('stock_ledger', function (l) { return l.at >= dayStart && ['Cek nozzle', 'Test print QC', 'Test PET film baru'].indexOf(l.type) >= 0; }).forEach(function (l) {
    var t = today[l.type] || (today[l.type] = { n: 0, m: 0 });
    t.n++; t.m = round3_(t.m - l.qty);
  });
  var codes = filmSkus_(db), used = 0, min = 0, reorder = 0;
  db.all('skus').forEach(function (k) { if (codes.indexOf(k.code) >= 0) { min += k.min_stock || 0; reorder += k.reorder_pcs || 0; } });
  db.filter('stock_ledger', function (l) { return l.at >= dayStart && l.qty < 0 && l.lot_code && SELISIH_TYPES_.indexOf(l.type) < 0 && codes.indexOf(l.sku_code) >= 0; }).forEach(function (l) { used -= l.qty; });
  var lots = db.filter('lots', function (l) { return l.status !== 'habis' && codes.indexOf(l.sku_code) >= 0; }).slice().sort(function (a, b) { return a.received_at - b.received_at || (a.lot_code < b.lot_code ? -1 : 1); });
  return {
    rolls: rollsOf_(lots, r ? r.lot.lot_code : null), min: min, reorder: reorder, usedToday: round3_(used),
    loaded: r ? { lot: r.lot.lot_code, sku: r.lot.sku_code, batch: r.lot.batch, left: r.lot.qty_left, initial: r.lot.qty_initial, bin: r.lot.bin, at: r.load.loaded_at, by: r.load.loaded_by } : null,
    defaults: { nozzle: s.filmNozzleCm, qc: s.filmQcCm, newfilm: s.filmNewCm, end: s.filmEndCm }, today: today
  };
}
function orderFilmParts_(o, doneY, doneM, s) {
  var y, m;
  if (o.rework_m) { y = o.rework_m; m = Math.max(0, filmOf_('dtf', o.rework_m, 1, s) - o.rework_m); }
  else { var film = o.film_m == null ? o.meter : o.film_m; y = Math.max(0, o.meter - doneY); m = Math.max(0, film - o.meter - doneM); }
  return [{ label: 'Produksi', qty: round3_(y) }, { label: 'Margin cetak', qty: round3_(m) }].filter(function (p) { return p.qty > 0; });
}
// Order DTF selesai cetak tanpa daftar roll: potong dari roll terpasang. null bila tidak ada roll terpasang.
function consumeLoaded_(ctx, o) {
  var db = ctx.db, r = loadedRoll_(db, true);
  if (!r) return null;
  var y = 0, mg = 0;
  db.filter('stock_ledger', function (l) { return l.ref === o.order_no; }).forEach(function (l) { if (l.type === 'Produksi') y -= l.qty; if (l.type === 'Margin cetak') mg -= l.qty; });
  var parts = orderFilmParts_(o, y, mg, numeric_(settings_(db)));
  if (!parts.length) return { lot: r.lot.lot_code, parts: parts };
  var total = round3_(parts.reduce(function (a, p) { return a + p.qty; }, 0));
  if (total > r.lot.qty_left + 1e-9) throw err_(409, 'Sisa roll terpasang ' + r.lot.lot_code + ' ' + r.lot.qty_left + ' m, order ini butuh ' + total + ' m. Isi pemakaian per roll (ganti roll di tengah order).');
  consume_(ctx, r.lot, parts, o.order_no, null, null);
  return { lot: r.lot.lot_code, parts: parts };
}
function filmReport_(lots, ledger, loaded) {
  function groupOf(t) { var g = null; Object.keys(FILM_GROUPS_).forEach(function (k) { if (FILM_GROUPS_[k].indexOf(t) >= 0) g = k; }); return g; }
  var KEYS = ['yield', 'internal', 'reject', 'selisih'], byLot = {};
  ledger.forEach(function (e) { (byLot[e.lot_code] = byLot[e.lot_code] || []).push(e); });
  var rolls = lots.map(function (l) {
    var sum = { yield: 0, internal: 0, reject: 0, selisih: 0 }, types = {};
    (byLot[l.lot_code] || []).forEach(function (e) { var g = groupOf(e.type); if (!g) return; sum[g] += -e.qty; types[e.type] = (types[e.type] || 0) - e.qty; });
    KEYS.forEach(function (k) { sum[k] = round3_(sum[k]); });
    Object.keys(types).forEach(function (k) { types[k] = round3_(types[k]); });
    var used = round3_(sum.yield + sum.internal + sum.reject + sum.selisih), run = loaded.indexOf(l.lot_code) >= 0;
    return { lot: l.lot_code, sku: l.sku_code, batch: l.batch, initial: l.qty_initial, left: l.qty_left || 0, used: used, yield: sum.yield, internal: sum.internal, reject: sum.reject, selisih: sum.selisih, types: types,
      yieldPct: used > 0 ? Math.round((sum.yield / used) * 1000) / 10 : null, place: run ? 'Mesin DTF' : l.status === 'habis' ? 'Habis' : l.bin || 'Menunggu put away',
      status: run ? 'running' : l.status, supplier: l.supplier, received: l.received_at };
  });
  var batches = [];
  rolls.forEach(function (r) {
    var b = batches.filter(function (x) { return x.batch === r.batch && x.sku === r.sku; })[0];
    if (!b) { b = { batch: r.batch, sku: r.sku, rolls: 0, running: false, initial: 0, left: 0, used: 0, yield: 0, internal: 0, reject: 0, selisih: 0, types: {}, received: r.received, supplier: r.supplier }; batches.push(b); }
    b.rolls++; b.running = b.running || r.status === 'running';
    ['initial', 'left', 'used'].concat(KEYS).forEach(function (k) { b[k] = round3_(b[k] + r[k]); });
    Object.keys(r.types).forEach(function (t) { b.types[t] = round3_((b.types[t] || 0) + r.types[t]); });
    b.received = Math.min(b.received, r.received);
  });
  batches.forEach(function (b) { b.yieldPct = b.used > 0 ? Math.round((b.yield / b.used) * 1000) / 10 : null; });
  batches.sort(function (a, b) { return (b.running - a.running) || b.received - a.received || (a.batch < b.batch ? -1 : 1); });
  return { batches: batches, rolls: rolls, groups: FILM_GROUPS_ };
}
function film_route_(ctx, action, b) {
  var db = ctx.db, u = ctx.user, s = numeric_(settings_(db));
  if (action === 'report' || action === 'day') {
    if (u.role !== 'master') {
      if (['manager', 'spv', 'op', 'gudang', 'cs', 'fat'].indexOf(u.role) < 0) throw err_(403, 'Tidak punya hak akses');
      var pg = pages_(db, u.role);
      if (!['stok', 'produksi', 'laporan', 'analysis'].some(function (p) { return pg.indexOf(p) >= 0; })) throw err_(403, 'Menu ini tidak diizinkan untuk peran Anda');
    }
    var codes = filmSkus_(db);
    if (action === 'day') {
      // Rincian PET film terpakai satu hari (00.00 sampai 24.00 WITA), per potongan dengan order dan customer.
      var cal2 = calendar_(settings_(db)), day = b.day == null ? localDay_(Date.now(), cal2) : str_(b, 'day', 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || isNaN(Date.parse(day + 'T00:00:00Z'))) throw err_(400, 'Tanggal tidak valid');
      var st0 = dayStart_(day, cal2), byNo = {};
      db.all('orders').forEach(function (o) { byNo[o.order_no] = o.customer_name; });
      var entries = db.filter('stock_ledger', function (l) { return l.at >= st0 && l.at < st0 + 86400000 && l.qty < 0 && l.lot_code && SELISIH_TYPES_.indexOf(l.type) < 0 && codes.indexOf(l.sku_code) >= 0; })
        .map(function (l) { return { at: l.at, lot: l.lot_code, type: l.type, m: round3_(-l.qty), ref: l.ref, customer: byNo[l.ref] || null, note: l.note, by: l.by_user }; });
      return { status: 200, data: { day: day, groups: FILM_GROUPS_, entries: entries } };
    }
    var lots = db.filter('lots', function (l) { return codes.indexOf(l.sku_code) >= 0; });
    var ledger = db.filter('stock_ledger', function (l) { return l.lot_code && codes.indexOf(l.sku_code) >= 0; });
    var loaded = db.filter('film_loads', function (x) { return x.unloaded_at == null; }).map(function (x) { return x.lot_code; });
    return { status: 200, data: filmReport_(lots, ledger, loaded) };
  }
  // Admin/CS ikut mencatat kegiatan harian dan margin akhir roll; loading dan kembali ke rak tetap Operator/SPV.
  allow_(ctx, action === 'activity' || (action === 'unload' && b.finish === true) ? ['op', 'spv', 'cs'] : ['op', 'spv'], 'produksi');
  function entry(lot, type, qty, ref, note) { db.insert('stock_ledger', { sku_code: lot.sku_code, lot_code: lot.lot_code, type: type, qty: qty, ref: ref, note: note, by_user: u.code, at: Date.now(), request_key: null }); }
  if (action === 'load') {
    var code = str_(b, 'lot', 40), cur = loadedRoll_(db, true);
    if (cur) throw err_(409, 'Roll ' + cur.lot.lot_code + ' masih terpasang. Lepas dulu sebelum memasang roll lain.');
    var lot = lotByCode_(db, code);
    if (lot.status !== 'tersedia') throw err_(409, lot.status === 'menunggu' ? 'Roll belum di-put away' : 'Roll ini sudah habis');
    if (filmSkus_(db).indexOf(lot.sku_code) < 0) throw err_(400, 'Roll ini bukan PET film DTF');
    var cm = b.new_test === true ? (b.cm === undefined || b.cm === null ? s.filmNewCm : filmCm_(b.cm, 'Test PET film baru')) : 0;
    var parts = cm > 0 ? [{ label: 'Test PET film baru', qty: round3_(cm / 100) }] : [];
    if (parts.length) totalParts_(lot, parts);
    var note = opt_(b, 'note', 300);
    db.insert('film_loads', { lot_code: code, machine: 'dtf', loaded_by: u.code, loaded_at: Date.now() });
    entry(lot, 'Loading', 0, 'Mesin DTF', lot.bin ? 'Dari bin ' + lot.bin : null);
    var left = parts.length ? consume_(ctx, lot, parts, 'Mesin DTF', note, null) : lot.qty_left;
    audit_(ctx, 'film_loaded', 'lot', code);
    return { status: 201, data: { ok: true, lot: code, left: left } };
  }
  if (action === 'activity') {
    var key = str_(b, 'request_key', 64), kind = one_(b, 'kind', Object.keys(FILM_ACTIVITY_)), def = FILM_ACTIVITY_[kind], label = def[0], ref = 'Mesin DTF', why = opt_(b, 'note', 300);
    if (kind === 'testprint') {
      var result = one_(b, 'result', ['yield', 'reject']);
      label = result === 'yield' ? 'Produksi' : 'Reject';
      why = why || (result === 'reject' ? 'Test print cetak reject' : 'Test print cetak dipakai (yield)');
    }
    if (kind === 'reject' && !why) throw err_(400, 'Isi alasan reject');
    if (db.find('stock_ledger', function (l) { return l.request_key === key; })) return { status: 201, data: { ok: true, duplicate: true } };
    var acm = def[1] && (b.cm === undefined || b.cm === null) ? s[def[1]] : filmCm_(b.cm, def[0]);
    if (!(acm > 0)) throw err_(400, def[0] + ' bernilai 0 cm di Pengaturan');
    if (kind === 'nozzle' && b.again !== true) {
      var cal = calendar_(settings_(db)), start = dayStart_(localDay_(Date.now(), cal), cal);
      var prev = db.filter('stock_ledger', function (l) { return l.type === 'Cek nozzle' && l.at >= start; }).pop();
      if (prev) throw err_(409, 'Cek nozzle hari ini sudah dicatat oleh ' + prev.by_user + '. Konfirmasi bila memang cek nozzle lagi.');
    }
    var orderNo = opt_(b, 'order_no', 40);
    if (orderNo) {
      var o = db.find('orders', function (x) { return x.order_no === orderNo; });
      if (!o || o.service !== 'dtf') throw err_(400, 'Nomor order DTF tidak ditemukan');
      if (label === 'Produksi' && ['antrian', 'produksi', 'curing'].indexOf(o.status) < 0) throw err_(409, 'Order ini tidak sedang menunggu atau dalam cetak');
      ref = orderNo;
    } else if (label === 'Produksi') throw err_(400, 'Test print yang menjadi yield wajib dipilih ordernya');
    // Reject wajib menyebut penyebab dan customer: dari order bila dipilih, selain itu diisi (atau "Internal").
    var rejectLog = null;
    if (kind === 'reject') {
      var who = orderNo ? o.customer_name : opt_(b, 'customer', 150);
      if (!who) throw err_(400, 'Isi customer yang terkena reject, atau pilih order (tulis Internal bila bukan untuk customer)');
      why = why + ' · Customer: ' + who;
      rejectLog = 'PET film reject ' + acm + ' cm: ' + why;
    }
    var r = loadedRoll_(db, true);
    if (!r) throw err_(409, 'Belum ada roll PET film terpasang di mesin DTF. Lakukan loading dulu.');
    var ap = [{ label: label, qty: round3_(acm / 100) }];
    totalParts_(r.lot, ap);
    var aleft = consume_(ctx, r.lot, ap, ref, why, key);
    if (rejectLog) db.insert('logs', { order_no: orderNo || '-', type: 'Reject', reason: rejectLog.slice(0, 500), value: null, counted: 0, by_user: u.code, at: Date.now() });
    return { status: 201, data: { ok: true, lot: r.lot.lot_code, type: label, cm: acm, left: aleft } };
  }
  // unload
  var finish = b.finish === true, rr = loadedRoll_(db, true);
  if (!rr) throw err_(409, 'Tidak ada roll terpasang');
  var ul = rr.lot, uleft = ul.qty_left;
  if (finish) {
    var ecm = b.cm === undefined || b.cm === null ? s.filmEndCm : filmCm_(b.cm, 'Margin akhir roll');
    var margin = round3_(Math.min(ecm / 100, ul.qty_left)), unote = opt_(b, 'note', 300);
    if (margin > 0) uleft = consume_(ctx, ul, [{ label: 'Margin akhir roll', qty: margin }], 'Mesin DTF', null, null);
    if (uleft > 0) {
      entry(ul, 'Habis', -uleft, 'Mesin DTF', unote || 'Selisih sisa roll saat habis');
      db.update('lots', ul, { qty_left: 0, status: 'habis' });
      recount_(db, ul.sku_code);
    }
  } else {
    var bin = str_(b, 'bin', 30).toUpperCase();
    if (!db.find('bins', function (x) { return x.code === bin; })) throw err_(400, 'Bin belum terdaftar di Master Bin');
    db.update('lots', ul, { bin: bin });
    entry(ul, 'Unloading', 0, bin, 'Mesin DTF ke bin ' + bin);
  }
  db.update('film_loads', rr.load, { unloaded_at: Date.now(), unloaded_by: u.code, result: finish ? 'habis' : 'rak' });
  audit_(ctx, 'film_unloaded', 'lot', ul.lot_code, { finish: finish });
  return { status: 200, data: { ok: true, lot: ul.lot_code, left: finish ? 0 : uleft } };
}

// ---------- Maintenance mesin / downtime (sama dengan src/routes/maintenance.ts) ----------
// Operator menandai mesin berhenti (nozzle, print bergaris, ganti tinta, ...). Jadwal antrian bergeser selama perbaikan,
// PET film untuk cek/test print terpotong sebagai internal usage, cetakan gagal tercatat sebagai reject, durasi masuk Report.
var MT_CAUSES_ = ['Nozzle tersumbat / cek nozzle', 'Hasil print bergaris', 'Ganti / isi tinta', 'Head cleaning', 'Film / kertas macet', 'Heater / curing bermasalah', 'Kalibrasi / setting mesin', 'Listrik / komputer / RIP', 'Servis rutin', 'Lainnya'];
var MT_FILM_ = 'Test maintenance';
function isOpenMt_(r) { return r.ended_at === null || r.ended_at === undefined || r.ended_at === ''; }
function openMaint_(db, machine) { return db.filter('maintenance', function (r) { return r.machine === machine && isOpenMt_(r); }).pop() || null; }
function mtEst_(v) {
  var n = Number(v);
  if (!(n % 1 === 0 && n >= 5 && n <= 4320)) throw err_(400, 'Perkiraan lama perbaikan diisi menit, 5 sampai 4320');
  return n;
}
function maintView_(r, t, cal) {
  var open = isOpenMt_(r);
  return { id: r.id, no: r.mt_no, machine: r.machine, cause: r.cause, note: r.note || '', estMin: Number(r.est_min), by: r.started_by, start: r.started_at,
    end: open ? null : r.ended_at, expect: open ? expectedEnd_(r, t, cal) : null, endBy: r.ended_by || null, action: r.action || '',
    filmCm: r.film_cm === '' || r.film_cm == null ? null : r.film_cm, rejectCm: r.reject_cm === '' || r.reject_cm == null ? null : r.reject_cm, order: r.order_no || null };
}
function maintState_(db, cal) {
  var rows = db.all('maintenance'), t = Date.now(), recent = rows.slice(-30);
  return rows.filter(function (r) { return isOpenMt_(r) || recent.indexOf(r) >= 0; }).sort(function (a, b) { return a.id - b.id; }).map(function (r) { return maintView_(r, t, cal); });
}
// Baris Report: minutes = lama berhenti di dalam rentang; lost = menit jam produksi efektif yang hilang di dalam rentang.
function maintReport_(rows, from, to, t, cal) {
  return rows.filter(function (r) { return r.started_at < to && (isOpenMt_(r) || r.ended_at >= from); }).sort(function (a, b) { return a.started_at - b.started_at || a.id - b.id; }).map(function (r) {
    var open = isOpenMt_(r), s = Math.max(r.started_at, from), e = Math.min(open ? t : r.ended_at, to);
    return { no: r.mt_no, day: localDay_(r.started_at, cal), machine: r.machine, cause: r.cause, note: r.note || '', action: r.action || '', start: r.started_at, end: open ? null : r.ended_at,
      minutes: Math.max(0, Math.round((e - s) / 60000)), lost: Math.round(effective_(s, e, cal) / 60), filmCm: Number(r.film_cm) || 0, rejectCm: Number(r.reject_cm) || 0, by: r.started_by, endBy: r.ended_by || null, order: r.order_no || null };
  });
}
function maintenance_(ctx, action, b) {
  allow_(ctx, ['op', 'spv'], 'produksi');
  var db = ctx.db, u = ctx.user, cal = calendar_(settings_(db)), t = Date.now();
  if (action === 'start') {
    var machine = one_(b, 'machine', MACHINE_LIST), cause = one_(b, 'cause', MT_CAUSES_), note = opt_(b, 'note', 300);
    if (cause === 'Lainnya' && !note) throw err_(400, 'Isi keterangan untuk penyebab Lainnya');
    var est = mtEst_(b.est_min), open = openMaint_(db, machine);
    if (open) throw err_(409, 'Mesin ini sudah dalam maintenance (' + open.mt_no + '). Selesaikan dulu.');
    var day = localDay_(t, cal), pre = 'MT-' + day.slice(2, 4) + day.slice(5, 7) + day.slice(8, 10) + '-', n = 0;
    db.all('maintenance').forEach(function (r) { if (String(r.mt_no).indexOf(pre) === 0) n = Math.max(n, Number(String(r.mt_no).slice(pre.length)) || 0); });
    var no = pre + ('0' + (n + 1)).slice(-2);
    var row = db.insert('maintenance', { mt_no: no, machine: machine, cause: cause, note: note, est_min: est, started_by: u.code, started_at: t });
    audit_(ctx, 'maintenance_start', 'maintenance', no, { machine: machine, cause: cause, est: est });
    return { status: 201, data: { ok: true, no: no, expect: expectedEnd_(row, t, cal) } };
  }
  var r = db.find('maintenance', function (x) { return x.id === Number(b.id); });
  if (!r) throw err_(404, 'Maintenance tidak ditemukan');
  if (!isOpenMt_(r)) throw err_(409, 'Maintenance ini sudah selesai');
  if (action === 'extend') {
    var est2 = mtEst_(b.est_min);
    db.update('maintenance', r, { est_min: est2 });
    audit_(ctx, 'maintenance_extend', 'maintenance', r.mt_no, { est: est2 });
    return { status: 200, data: { ok: true, no: r.mt_no, expect: expectedEnd_(r, t, cal) } };
  }
  // end: tindakan, PET film cek/test print (internal usage) dan cetakan gagal (reject) dari roll terpasang.
  var act = str_(b, 'action', 300);
  var filmCm = b.film_cm == null || b.film_cm === 0 ? 0 : filmCm_(b.film_cm, 'PET film cek / test print');
  var rejectCm = b.reject_cm == null || b.reject_cm === 0 ? 0 : filmCm_(b.reject_cm, 'Cetakan gagal');
  var orderNo = opt_(b, 'order_no', 40), customer = 'Internal';
  if ((filmCm || rejectCm) && r.machine !== 'dtf') throw err_(400, 'Potongan PET film hanya untuk mesin DTF');
  if (orderNo) {
    var o = db.find('orders', function (x) { return x.order_no === orderNo; });
    if (!o || o.service !== 'dtf') throw err_(400, 'Nomor order DTF tidak ditemukan');
    customer = o.customer_name;
  }
  var left = null, lot = null;
  if (filmCm || rejectCm) {
    var roll = loadedRoll_(db, true);
    if (!roll) throw err_(409, 'Belum ada roll PET film terpasang di mesin DTF. Kosongkan cm PET film atau lakukan loading dulu.');
    var why = r.mt_no + ': ' + r.cause;
    lot = roll.lot.lot_code;
    var parts = [];
    if (filmCm) parts.push({ label: MT_FILM_, qty: round3_(filmCm / 100) });
    if (rejectCm) parts.push({ label: 'Reject', qty: round3_(rejectCm / 100) });
    totalParts_(roll.lot, parts);
    if (filmCm) left = consume_(ctx, roll.lot, [parts[0]], r.mt_no, why, null);
    if (rejectCm) {
      left = consume_(ctx, roll.lot, [parts[parts.length - 1]], orderNo || r.mt_no, why + ' · Customer: ' + customer, null);
      db.insert('logs', { order_no: orderNo || '-', type: 'Reject', reason: ('Reject ' + round3_(rejectCm / 100) + ' m (' + rejectCm + ' cm) karena maintenance ' + why + ' · Customer: ' + customer).slice(0, 500), value: null, counted: 0, by_user: u.code, at: Date.now() });
    }
  }
  db.update('maintenance', r, { ended_at: t, ended_by: u.code, action: act, film_cm: filmCm || null, reject_cm: rejectCm || null, order_no: orderNo });
  audit_(ctx, 'maintenance_end', 'maintenance', r.mt_no, { filmCm: filmCm, rejectCm: rejectCm });
  return { status: 200, data: { ok: true, no: r.mt_no, minutes: Math.round((t - r.started_at) / 60000), lot: lot, left: left } };
}

// ---------- Booking kapasitas oleh customer (sama dengan src/routes/bookings.ts) ----------
// Customer (atau CS/SPV atas nama customer) menahan slot di Capacity Board. Booking hangus otomatis setelah
// Pengaturan bookingMin menit (default 30) bila belum jadi order; order yang ditautkan mewarisi urutan antrian booking.
var BK_STAFF_ = ['cs', 'spv'];
function bkSweep_(db, now) {
  db.filter('bookings', function (r) { return r.status === 'aktif' && r.expires_at <= now; }).forEach(function (r) { db.update('bookings', r, { status: 'hangus', closed_at: r.expires_at, closed_by: 'SISTEM' }); });
}
function bkStatus_(r, now) { return r.status === 'aktif' && r.expires_at <= now ? 'hangus' : r.status; }
function bkView_(r, now) {
  return { id: r.id, no: r.bk_no, custCode: r.customer_code, customer: r.customer_name, service: r.service, meter: Number(r.meter), note: r.note || '', status: bkStatus_(r, now),
    by: r.created_by, created: r.created_at, expires: r.expires_at, closedBy: r.closed_by || null, closed: r.closed_at === '' || r.closed_at == null ? null : r.closed_at, order: r.order_no || null };
}
// Customer milik akun: role customer, kolom store = kode customer.
function bkCustomer_(db, u) {
  var code = String(u.store || '').toUpperCase();
  var c = code ? db.find('customers', function (x) { return String(x.code || '').toUpperCase() === code; }) : null;
  if (!c) throw err_(403, 'Akun ini belum terhubung ke data customer. Hubungi CS SDP.');
  return c;
}
// Tautkan booking ke order: booking selesai, order memakai urutan antrian booking bila lebih awal.
function bkLink_(db, r, o, by, now) {
  var started = ['produksi', 'curing', 'qc', 'serah', 'selesai', 'ditolak'].indexOf(o.status) >= 0;
  if (!started && r.created_at < (o.slot_at == null || o.slot_at === '' ? o.created_at : o.slot_at)) db.update('orders', o, { slot_at: r.created_at });
  db.update('bookings', r, { status: 'order', order_no: o.order_no, closed_by: by, closed_at: now });
}
// Order baru dari Input Order untuk customer yang punya booking aktif layanan sama: otomatis ditautkan (booking terlama).
function bkAutoLink_(db, o, by) {
  if (!o.customer_id) return null;
  var now = Date.now(), r = db.filter('bookings', function (x) { return bkActive_(x, now) && x.customer_id === o.customer_id && x.service === o.service; }).sort(function (a, b) { return a.created_at - b.created_at; })[0];
  if (!r) return null;
  bkLink_(db, r, o, by, now);
  return r.bk_no;
}
function bookings_(ctx, id, action, b) {
  var db = ctx.db, u = ctx.user, now = Date.now(), cust = u.role === 'customer';
  if (cust) allow_(ctx, ['customer'], 'booking'); else allow_(ctx, BK_STAFF_, 'papan');
  bkSweep_(db, now);
  var raw = settings_(db), s = numeric_(raw);
  if (action === 'create') {
    var c = cust ? bkCustomer_(db, u) : (function () {
      var code = str_(b, 'customer_code', 40).toUpperCase();
      var x = db.find('customers', function (y) { return String(y.code || '').toUpperCase() === code; });
      if (!x) throw err_(400, 'Kode customer tidak ditemukan');
      return x;
    })();
    var service = one_(b, 'service', ['dtf', 'sub']), meter = num_(b, 'meter');
    meter = Math.round(meter * 100) / 100;
    if (meter < 0.1) throw err_(400, 'Panjang booking minimal 0,1 m');
    if (meter > s.bookingMaxM) throw err_(400, 'Panjang booking maksimal ' + s.bookingMaxM + ' m. Untuk lebih panjang hubungi CS SDP.');
    var mine = db.filter('bookings', function (x) { return x.customer_id === c.id && bkActive_(x, now); }).length;
    if (mine >= s.bookingMax) throw err_(409, 'Customer ini sudah punya ' + mine + ' booking aktif (maksimal ' + s.bookingMax + '). Selesaikan atau batalkan dulu.');
    var cfg = planConfig_(raw, db);
    var ready = readyFor_(activeJobs_(db), now, cfg, service, meter);
    var day = localDay_(now, cfg.cal), pre = 'BK-' + day.slice(2, 4) + day.slice(5, 7) + day.slice(8, 10) + '-', n = 0;
    db.all('bookings').forEach(function (r) { if (String(r.bk_no).indexOf(pre) === 0) n = Math.max(n, Number(String(r.bk_no).slice(pre.length)) || 0); });
    var no = pre + ('0' + (n + 1)).slice(-2), expires = now + s.bookingMin * 60000;
    db.insert('bookings', { bk_no: no, customer_id: c.id, customer_code: c.code, customer_name: c.name, service: service, meter: meter, note: opt_(b, 'note', 300), status: 'aktif', created_by: u.code, created_at: now, expires_at: expires });
    audit_(ctx, 'booking_created', 'booking', no, { customer: c.code, service: service, meter: meter });
    return { status: 201, data: { ok: true, no: no, expires: expires, ready: ready } };
  }
  var r = db.find('bookings', function (x) { return x.id === Number(id); });
  if (!r || (cust && r.customer_id !== bkCustomer_(db, u).id)) throw err_(404, 'Booking tidak ditemukan');
  if (r.status !== 'aktif') throw err_(409, 'Booking ' + r.bk_no + ' sudah ' + (r.status === 'order' ? 'jadi order ' + r.order_no : r.status));
  if (action === 'cancel') {
    db.update('bookings', r, { status: 'batal', closed_by: u.code, closed_at: now });
    audit_(ctx, 'booking_cancelled', 'booking', r.bk_no);
    return { status: 200, data: { ok: true } };
  }
  // link: CS/SPV menautkan booking ke order yang sudah dibuat (Input Order atau nota Moka).
  if (cust) throw err_(403, 'Tidak punya hak akses');
  var orderNo = str_(b, 'order_no', 40);
  var o = db.find('orders', function (x) { return x.order_no === orderNo; });
  if (!o) throw err_(404, 'Order ' + orderNo + ' tidak ditemukan');
  if (o.service !== r.service) throw err_(400, 'Layanan order berbeda dengan booking');
  if (o.status === 'selesai' || o.status === 'ditolak') throw err_(409, 'Order ini sudah ' + o.status);
  if (db.find('bookings', function (x) { return x.order_no === orderNo; })) throw err_(409, 'Order ini sudah ditautkan ke booking lain');
  bkLink_(db, r, o, u.code, now);
  audit_(ctx, 'booking_linked', 'booking', r.bk_no, { order: orderNo });
  return { status: 200, data: { ok: true, order: orderNo } };
}
// Papan untuk customer: slot order lain hanya "Terisi" tanpa nomor dan nama; booking miliknya tampil lengkap.
function bkBoard_(board, custId) {
  return board.map(function (row) {
    return { day: row.day, machine: row.machine, today: row.today, capacity: row.capacity, free: row.free, segs: row.segs.map(function (g) {
      if (g.kind === 'book' && g.cust === custId) return { kind: 'book', mine: true, meter: g.meter, order_no: g.order_no, expires: g.expires, start: g.start, end: g.end };
      if (['run', 'sch', 'late', 'book', 'down'].indexOf(g.kind) >= 0) return { kind: 'busy', meter: g.meter, start: g.start, end: g.end };
      return { kind: g.kind, meter: g.meter, start: g.start, end: g.end };
    }) };
  });
}

// ---------- Tinta, powder, kertas sublim, dan kertas pelindung per botol / pack / roll: pasang di mesin, titik pengajuan (sama dengan src/routes/supply.ts dan src/lib/supply.ts) ----------
// Safety stock (titik pengajuan) 12-12: tinta putih DTF 5 botol, tinta lain 2 botol, powder 1 drum/pack, PET film 5 roll (500 m).
// Sublim (perkiraan, belum berjalan): tinta 2 botol, kertas sublim 200 m (2 roll 100 m), kertas pelindung 100 m, kain 100 m per jenis.
var REORDER_SEED_ = {
  'SDP-DTF-INK-WH': 5, 'SDP-DTF-INK-CY': 2, 'SDP-DTF-INK-MG': 2, 'SDP-DTF-INK-YL': 2, 'SDP-DTF-INK-BK': 2, 'SDP-DTF-PWD-01': 1, 'SDP-DTF-FLM-60': 500,
  'SDP-SUB-INK-CY': 2, 'SDP-SUB-INK-MG': 2, 'SDP-SUB-INK-YL': 2, 'SDP-SUB-INK-BK': 2, 'SDP-SUB-PPR-01': 200, 'SDP-SUB-TSU-01': 100
};
var FABRIC_REORDER_M_ = 100;
var SUPPLY_ORDER_ = ['CY', 'MG', 'YL', 'BK', 'WH'], SUPPLY_MACHINES_ = ['dtf', 'subp', 'cal'];
var MACHINE_PLACE_ = { dtf: 'Mesin DTF', subp: 'Printer Sublim', cal: 'Mesin Press' };
function isSupply_(k) { return isMaterial_(k) && SUPPLY_MACHINES_.indexOf(k.machine) >= 0 && (k.unit === 'ml' || k.unit === 'gram' || PACKAGE_SKUS.indexOf(k.code) >= 0 || (k.machine === 'subp' && k.unit === 'meter')); }
function supplyRank_(code, unit, machine) {
  var i = -1;
  SUPPLY_ORDER_.forEach(function (c, j) { if (i < 0 && code.slice(-(c.length + 1)) === '-' + c) i = j; });
  return Math.max(0, SUPPLY_MACHINES_.indexOf(machine)) * 100 + (unit === 'ml' ? (i < 0 ? SUPPLY_ORDER_.length : i) : 10);
}
function reorderStatus_(packs, reorder) {
  if (reorder == null || !(reorder > 0)) return null;
  return packs <= 0 ? 'kosong' : packs <= reorder ? 'ajukan' : 'aman';
}
// undefined = tidak diubah, null = tanpa titik pengajuan.
function reorder_(b) {
  if (b.reorder === undefined) return undefined;
  if (b.reorder === null || b.reorder === '') return null;
  if (typeof b.reorder !== 'number' || Math.floor(b.reorder) !== b.reorder || b.reorder < 0 || b.reorder > 100000) throw err_(400, 'Titik pengajuan diisi bilangan bulat: botol / pack, atau meter untuk SKU roll (0 sampai 100000)');
  return b.reorder;
}
var AUTO_USE_ = 'Pakai per m film', NO_INK_ = 'Margin akhir roll';
// Pemakaian otomatis per mesin: DTF per m PET film, printer sublim per m kertas, press per m order.
var AUTO_USE_BY_ = { dtf: AUTO_USE_, subp: 'Pakai per m kertas', cal: 'Pakai per m press' }, MEDIA_ = { dtf: 'PET film', subp: 'kertas sublim', cal: 'press' };
var PER_M_HINT_ = { 'SDP-DTF-INK-WH': 12, 'SDP-DTF-INK-CY': 3, 'SDP-DTF-INK-MG': 3, 'SDP-DTF-INK-YL': 3, 'SDP-DTF-INK-BK': 2.5, 'SDP-DTF-PWD-01': 35,
  'SDP-SUB-INK-CY': 4, 'SDP-SUB-INK-MG': 4, 'SDP-SUB-INK-YL': 4, 'SDP-SUB-INK-BK': 4, 'SDP-SUB-TSU-01': 1 };
function actualPerM_(initial, meters) { return meters > 0 ? Math.round((initial / meters) * 100) / 100 : null; }
// Baseline otomatis dari loading berurutan SKU yang sama: isi botol / pack sebelumnya habis untuk sekian cm hasil cetak
// (order selesai cetak di mesin itu) di antara dua loading. Sama dengan inkBaselines di src/lib/supply.ts.
function inkBaselines_(loads, printed) {
  var list = [];
  for (var i = 0; i + 1 < loads.length; i++) {
    var a = loads[i], b = loads[i + 1];
    if (a.result !== 'habis' || !(a.qty_initial > 0)) continue;
    var cm = 0;
    printed.forEach(function (p) { if (p.at >= a.loaded_at && p.at < b.loaded_at) cm += p.cm; });
    cm = Math.round(cm * 10) / 10;
    list.push({ lot: a.lot_code, batch: a.batch, qty: a.qty_initial, cm: cm, perCm: cm > 0 ? Math.round((a.qty_initial / cm) * 10000) / 10000 : null, from: a.loaded_at, to: b.loaded_at });
  }
  list.reverse();
  var use = list.filter(function (x) { return x.cm > 0; }).slice(0, 3), q = 0, c = 0;
  use.forEach(function (x) { q += x.qty; c += x.cm; });
  var perCm = c > 0 ? Math.round((q / c) * 10000) / 10000 : null;
  return { list: list.slice(0, 5), n: use.length, qty: round3_(q), cm: Math.round(c * 10) / 10, perCm: perCm, perM: perCm == null ? null : round3_(perCm * 100) };
}
// cm hasil cetak per order selesai cetak (area print, atau meter order bila kosong). DTF: order DTF; sublim: order sublim.
function printedCm_(db, machine) {
  var svc = machine === 'dtf' ? 'dtf' : 'sub';
  return db.filter('orders', function (o) { return o.service === svc && o.finished_at && o.status !== 'ditolak'; }).map(function (o) { return { at: o.finished_at, cm: (Number(o.film_m) || Number(o.meter) || 0) * 100 }; });
}
// Bahan utama mesin (PET film DTF, kertas sublim): dipotong per meter order, bukan per baseline.
function mainCodes_(db, machine) { return candidates_(db.all('skus'), machine, null); }
// Media mesin terpotong sekian meter: tinta / powder / kertas pelindung terpasang di mesin itu yang punya baseline ikut dipotong (sampai 0, kemasan tidak ditutup otomatis).
function followMachine_(ctx, machine, meters, ref) {
  var db = ctx.db, main = mainCodes_(db, machine);
  var skus = supplySkus_(db).filter(function (k) { return k.machine === machine && Number(k.use_per_m) > 0 && main.indexOf(k.code) < 0; });
  if (!skus.length) return;
  var loaded = loadedSupplies_(db, true);
  skus.forEach(function (k) {
    var L = loaded[k.code];
    if (!L) return;
    var rate = Number(k.use_per_m), want = round3_(meters * rate), take = round3_(Math.min(want, L.lot.qty_left || 0));
    if (take <= 0) return;
    db.insert('stock_ledger', { sku_code: k.code, lot_code: L.lot.lot_code, type: AUTO_USE_BY_[machine], qty: -take, ref: ref, note: meters + ' m ' + MEDIA_[machine] + ' x ' + rate + ' ' + k.unit + '/m' + (take < want ? ', estimasi habis (kurang ' + round3_(want - take) + ' ' + k.unit + ')' : ''), by_user: ctx.user.code, at: Date.now(), request_key: null });
    db.update('lots', L.lot, { qty_left: round3_((L.lot.qty_left || 0) - take) });
    recount_(db, k.code);
  });
}
function followFilm_(ctx, meters, ref) { followMachine_(ctx, 'dtf', meters, ref); }
// Selesai print sublim tanpa isian roll: potong kertas sublim dari roll terpasang sepanjang meter order (cetak ulang: meter reject).
function consumeLoadedPaper_(ctx, o) {
  var db = ctx.db, main = mainCodes_(db, 'subp'), loaded = loadedSupplies_(db, true), L = null;
  Object.keys(loaded).forEach(function (k) { if (!L && main.indexOf(k) >= 0) L = loaded[k]; });
  if (!L) return null;
  var meter = round3_(o.rework_m == null ? o.meter : o.rework_m);
  if (meter > (L.lot.qty_left || 0) + 1e-9) throw err_(409, 'Sisa kertas terpasang ' + L.lot.lot_code + ' ' + (L.lot.qty_left || 0) + ' m, order ini butuh ' + meter + ' m. Isi pemakaian per roll (ganti roll di tengah order).');
  var parts = [{ label: 'Produksi', qty: meter }];
  consume_(ctx, L.lot, parts, o.order_no, null, null);
  return { lot: L.lot.lot_code, parts: parts };
}
function mediaMeters_(db, machine, from, to) {
  var codes = mainCodes_(db, machine), m = 0;
  db.filter('stock_ledger', function (l) { return l.qty < 0 && l.at >= from && l.at <= to && [NO_INK_, 'Habis'].concat(SELISIH_TYPES_).indexOf(l.type) < 0 && codes.indexOf(l.sku_code) >= 0; }).forEach(function (l) { m -= l.qty; });
  return round3_(m);
}
function filmMeters_(db, from, to) { return mediaMeters_(db, 'dtf', from, to); }
function supplySkus_(db) {
  return db.all('skus').filter(isSupply_).slice().sort(function (a, b) { return supplyRank_(a.code, a.unit, a.machine) - supplyRank_(b.code, b.unit, b.machine) || (a.code < b.code ? -1 : 1); });
}
function loadedSupplies_(db, close) {
  var out = {};
  db.filter('supply_loads', function (x) { return x.unloaded_at == null; }).forEach(function (row) {
    var lot = db.find('lots', function (x) { return x.lot_code === row.lot_code; });
    if (!lot || lot.status !== 'tersedia') {
      if (close) db.update('supply_loads', row, { unloaded_at: Date.now(), unloaded_by: 'sistem', result: 'habis' });
      return;
    }
    out[row.sku_code] = { load: row, lot: lot };
  });
  return out;
}
function supplyState_(db, dayStart) {
  var skus = supplySkus_(db);
  if (!skus.length) return { slots: [] };
  var loaded = loadedSupplies_(db, false), codes = skus.map(function (k) { return k.code; }), lasts = {};
  // Kalibrasi: botol / pack terakhir yang habis (dipasang utuh), isi awal dibagi meter media (PET film / kertas sublim) selama terpasang.
  var mainSub = mainCodes_(db, 'subp');
  db.filter('supply_loads', function (x) { return x.result === 'habis' && x.unloaded_by !== 'sistem'; }).slice(-100).reverse().forEach(function (d) {
    var k = skus.filter(function (x) { return x.code === d.sku_code; })[0];
    if (!k || ['dtf', 'subp'].indexOf(k.machine) < 0 || lasts[d.sku_code] || mainSub.indexOf(k.code) >= 0) return;
    var lot = db.find('lots', function (x) { return x.lot_code === d.lot_code; });
    if (!lot) return;
    var before = 0;
    db.filter('stock_ledger', function (l) { return l.lot_code === d.lot_code && l.at < d.loaded_at && l.type !== 'GR' && l.type !== 'Koreksi GR'; }).forEach(function (l) { before += l.qty || 0; });
    if (Math.abs(before) > 1e-9) return;
    var meters = mediaMeters_(db, k.machine, d.loaded_at, d.unloaded_at);
    lasts[d.sku_code] = { lot: d.lot_code, initial: lot.qty_initial, meters: meters, perM: actualPerM_(lot.qty_initial, meters), at: d.unloaded_at };
  });
  var lots = db.filter('lots', function (l) { return l.status !== 'habis' && codes.indexOf(l.sku_code) >= 0; }).slice().sort(function (a, b) { return a.received_at - b.received_at || (a.lot_code < b.lot_code ? -1 : 1); });
  var lotInfo = {}, printed = {}, bases = {};
  db.all('lots').forEach(function (l) { if (codes.indexOf(l.sku_code) >= 0) lotInfo[l.lot_code] = l; });
  skus.forEach(function (k) {
    if (mainSub.indexOf(k.code) >= 0) return;
    if (!printed[k.machine]) printed[k.machine] = printedCm_(db, k.machine);
    var loads = db.filter('supply_loads', function (x) { return x.sku_code === k.code; }).slice().sort(function (a, b) { return a.loaded_at - b.loaded_at || a.id - b.id; })
      .map(function (x) { var l = lotInfo[x.lot_code] || {}; return { lot_code: x.lot_code, batch: l.batch || null, qty_initial: Number(l.qty_initial) || 0, loaded_at: x.loaded_at, result: x.result }; });
    bases[k.code] = inkBaselines_(loads, printed[k.machine]);
  });
  return {
    slots: skus.map(function (k) {
      var L = loaded[k.code], mine = lots.filter(function (l) { return l.sku_code === k.code; });
      var rack = mine.filter(function (l) { return l.status === 'tersedia' && (!L || l.lot_code !== L.lot.lot_code); });
      var today = 0;
      db.filter('stock_ledger', function (l) { return l.sku_code === k.code && l.at >= (dayStart || 0) && l.qty < 0 && SELISIH_TYPES_.indexOf(l.type) < 0; }).forEach(function (l) { today -= l.qty; });
      return {
        main: mainSub.indexOf(k.code) >= 0, media: MEDIA_[k.machine],
        perM: k.use_per_m == null ? null : k.use_per_m, last: lasts[k.code] || null, today: round3_(today), base: bases[k.code] || null,
        sku: k.code, name: k.name, unit: k.unit, machine: k.machine, reorder: k.reorder_pcs == null ? null : k.reorder_pcs, packs: mine.length,
        waiting: mine.filter(function (l) { return l.status === 'menunggu'; }).length,
        loaded: L ? { lot: L.lot.lot_code, batch: L.lot.batch, left: L.lot.qty_left || 0, initial: L.lot.qty_initial, at: L.load.loaded_at, by: L.load.loaded_by } : null,
        rack: rack.map(function (l) { return { lot: l.lot_code, batch: l.batch, bin: l.bin, left: l.qty_left || 0, initial: l.qty_initial }; })
      };
    })
  };
}
function supply_route_(ctx, action, b) {
  var db = ctx.db, u = ctx.user;
  allow_(ctx, ['op', 'spv'], 'produksi');
  function entry(lot, type, qty, ref, note) { db.insert('stock_ledger', { sku_code: lot.sku_code, lot_code: lot.lot_code, type: type, qty: qty, ref: ref, note: note, by_user: u.code, at: Date.now(), request_key: null }); }
  function release(cur, finish, bin, note) {
    var lot = cur.lot, ks = db.find('skus', function (x) { return x.code === lot.sku_code; }), place = (ks && MACHINE_PLACE_[ks.machine]) || 'Mesin';
    if (finish) {
      entry(lot, 'Habis', -(lot.qty_left || 0), place, note || 'Kemasan habis di mesin');
      db.update('lots', lot, { qty_left: 0, status: 'habis' });
      recount_(db, lot.sku_code);
    } else {
      if (!bin) throw err_(400, 'Pilih bin tujuan');
      if (!db.find('bins', function (x) { return x.code === bin; })) throw err_(400, 'Bin belum terdaftar di Master Bin');
      db.update('lots', lot, { bin: bin });
      entry(lot, 'Unloading', 0, bin, place + ' ke bin ' + bin);
    }
    db.update('supply_loads', cur.load, { unloaded_at: Date.now(), unloaded_by: u.code, result: finish ? 'habis' : 'rak' });
  }
  if (action === 'load') {
    var code = str_(b, 'lot', 40), prev = b.prev == null ? null : one_(b, 'prev', ['habis', 'rak']), bin = b.bin == null ? null : str_(b, 'bin', 30).toUpperCase();
    var lot = lotByCode_(db, code), sku = supplySkus_(db).filter(function (k) { return k.code === lot.sku_code; })[0];
    if (!sku) throw err_(400, 'Kemasan ini bukan tinta, powder, atau kertas yang dipasang di mesin');
    if (lot.status !== 'tersedia') throw err_(409, lot.status === 'menunggu' ? 'Botol / pack belum di-put away' : 'Botol / pack ini sudah habis');
    var cur = loadedSupplies_(db, true)[lot.sku_code], replaced = null;
    if (cur) {
      if (cur.lot.lot_code === code) throw err_(409, code + ' sudah terpasang');
      if (!prev) throw err_(409, cur.lot.lot_code + ' masih terpasang untuk ' + sku.name + '. Tandai habis atau kembalikan ke rak dulu.');
      release(cur, prev === 'habis', bin, null);
      replaced = cur.lot.lot_code;
    }
    db.insert('supply_loads', { lot_code: code, sku_code: lot.sku_code, loaded_by: u.code, loaded_at: Date.now() });
    entry(lot, 'Loading', 0, MACHINE_PLACE_[sku.machine], lot.bin ? 'Dari bin ' + lot.bin : null);
    audit_(ctx, 'supply_loaded', 'lot', code, replaced ? { replaced: replaced, prev: prev } : undefined);
    return { status: 201, data: { ok: true, lot: code, sku: lot.sku_code, replaced: replaced } };
  }
  // unload
  var us = str_(b, 'sku', 60), finish = b.finish === true, ubin = finish ? null : str_(b, 'bin', 30).toUpperCase();
  var uc = loadedSupplies_(db, true)[us];
  if (!uc) throw err_(409, 'Tidak ada botol / pack terpasang untuk SKU ini');
  release(uc, finish, ubin, opt_(b, 'note', 300));
  audit_(ctx, 'supply_unloaded', 'lot', uc.lot.lot_code, { finish: finish });
  return { status: 200, data: { ok: true, lot: uc.lot.lot_code } };
}

// ---------- Analysis (sama dengan src/lib/analytics.ts) ----------
var TARGETS = { ontimeMin: 95, rejectMax: 2, wasteMax: 3, utilMin: 70, utilMax: 90 };
function round1_(n) { return Math.round(n * 10) / 10; }
function pct_(a, b) { return b > 0 ? round1_((a / b) * 100) : null; }
function isoDay_(t) { return new Date(t).toISOString().slice(0, 10); }
function ranges_(period, date, cal) {
  var D = 864e5, base = Date.parse(date + 'T00:00:00Z'), d = new Date(base), first = date, previous;
  var next;
  if (period === 'day') {
    next = isoDay_(base + D);
    var p = base - D;
    for (var i = 0; i < 14 && !effective_(dayStart_(isoDay_(p), cal), dayStart_(isoDay_(p), cal) + D, cal); i++) p -= D;
    previous = isoDay_(p);
  } else if (period === 'week') {
    var monday = base - ((d.getUTCDay() + 6) % 7) * D;
    first = isoDay_(monday); next = isoDay_(monday + 7 * D); previous = isoDay_(monday - 7 * D);
  } else if (period === 'month') {
    first = isoDay_(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)); next = isoDay_(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)); previous = isoDay_(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1));
  } else {
    first = d.getUTCFullYear() + '-01-01'; next = (d.getUTCFullYear() + 1) + '-01-01'; previous = (d.getUTCFullYear() - 1) + '-01-01';
  }
  var current = { from: dayStart_(first, cal), to: dayStart_(next, cal) };
  var prev = period === 'day' ? { from: dayStart_(previous, cal), to: dayStart_(previous, cal) + D } : { from: dayStart_(previous, cal), to: current.from };
  return { current: current, previous: prev };
}
var FILM_INTERNAL_ = ['Cek nozzle', 'Test print QC', 'Test PET film baru', 'Margin akhir roll', 'Margin cetak', 'Test maintenance'];
// Head to head PET film: print bagus dibanding semua pemakaian lain.
function film_(data, range, skus) {
  skus = skus || data.filmSkus;
  var rows = data.ledger.filter(function (l) { return l.at >= range.from && l.at < range.to && skus.indexOf(l.sku_code) >= 0 && ['Produksi', 'Test print', 'Reject', 'Refund', 'Waste', 'Habis', 'Opname'].concat(FILM_INTERNAL_).indexOf(l.type) >= 0 && (l.qty < 0 || l.type === 'Produksi'); });
  var total2 = function (list) { return round1_(list.reduce(function (a, l) { return a - l.qty; }, 0)); };
  var of = function (types) { return total2(rows.filter(function (l) { return types.indexOf(l.type) >= 0; })); };
  var good = of(['Produksi']), test = of(['Test print']), reject = of(['Reject']), refund = of(['Refund']), waste = of(['Waste']), other = of(['Habis', 'Opname']), internal = of(FILM_INTERNAL_);
  var total = round1_(good + test + internal + reject + refund + waste + other);
  var keys = [];
  rows.forEach(function (l) { if (l.type === 'Produksi') return; var k = l.type + '|' + (l.note || 'Tanpa keterangan'); if (keys.indexOf(k) < 0) keys.push(k); });
  var reasons = keys.map(function (k) {
    var type = k.slice(0, k.indexOf('|')), reason = k.slice(k.indexOf('|') + 1);
    return { type: type, reason: reason, meter: total2(rows.filter(function (l) { return l.type === type && (l.note || 'Tanpa keterangan') === reason; })) };
  }).sort(function (a, b) { return b.meter - a.meter || (a.type + a.reason < b.type + b.reason ? -1 : 1); }).slice(0, 20);
  return { total: total, good: good, test: test, internal: internal, reject: reject, refund: refund, waste: waste, other: other, yield: pct_(good, total), reasons: reasons };
}
function summarize_(data, range, now, cfg) {
  var inside = function (t) { return t !== null && t !== undefined && t >= range.from && t < range.to; };
  var sum = function (list, f) { return list.reduce(function (a, x) { return a + f(x); }, 0); };
  var created = data.orders.filter(function (o) { return inside(o.created_at) && o.status !== 'ditolak'; });
  var value = sum(created, function (o) { return o.total; });
  var summary = { orders: created.length, meter: round1_(sum(created, function (o) { return o.meter; })), value: value,
    paid: sum(data.payments.filter(function (p) { return inside(p.at); }), function (p) { return p.amount; }), aov: created.length ? Math.round(value / created.length) : 0 };
  var finished = data.orders.filter(function (o) { return inside(o.finished_at); });
  var meterOf = function (service) { return sum(finished.filter(function (o) { return o.service === service; }), function (o) { return o.meter; }); };
  var end = Math.min(range.to, now);
  var begin = data.firstOrderAt === null ? end : Math.max(range.from, dayStart_(localDay_(data.firstOrderAt, cfg.cal), cfg.cal));
  var machines = MACHINE_LIST.map(function (m) {
    var meter = round1_(meterOf(m === 'dtf' ? 'dtf' : 'sub')), norm = cfg.norms[m];
    var capacity = norm && end > begin ? round1_(effective_(begin, end, cfg.cal) / norm) : null;
    return { machine: m, meter: meter, capacity: capacity, util: capacity ? pct_(meter, capacity) : null };
  });
  var byId = {};
  data.orders.forEach(function (o) { byId[o.id] = o; });
  var done = data.ready.filter(function (r) { return inside(r.at) && byId[r.id] && r.at >= byId[r.id].created_at; }).map(function (r) { return { o: byId[r.id], at: r.at }; });
  var onTime = done.filter(function (x) { return x.at <= (x.o.deadline ? deadlineTime_(x.o.deadline, cfg.cal) : slaDue_(x.o.approved_at === null ? x.o.created_at : x.o.approved_at, cfg.cal)); }).length;
  var leads = done.filter(function (x) { return x.o.approved_at; }).map(function (x) { return (x.at - x.o.approved_at) / 3600000; });
  var ready = { count: done.length, ontime: onTime, pct: pct_(onTime, done.length), leadHours: leads.length ? round1_(sum(leads, function (x) { return x; }) / leads.length) : null };
  var produced = round1_(sum(finished, function (o) { return o.meter; }));
  var rejectM = round1_(sum(data.logs.filter(function (l) { return l.type === 'Reject' && inside(l.at); }), function (l) { var m = /([0-9]+(?:\.[0-9]+)?) m /.exec(l.reason); return m ? Number(m[1]) : 0; }));
  var used = data.ledger.filter(function (l) { return inside(l.at) && (l.qty < 0 || l.type === 'Produksi') && data.meterSkus.indexOf(l.sku_code) >= 0 && ['Produksi', 'Test print', 'Reject', 'Refund', 'Waste'].indexOf(l.type) >= 0; });
  var usedOf = function (type) { return round1_(sum(used.filter(function (l) { return !type || l.type === type; }), function (l) { return -l.qty; })); };
  var quality = { produced: produced, rejectM: rejectM, rejectPct: pct_(rejectM, produced), usedM: usedOf(), testM: usedOf('Test print'), wasteM: usedOf('Waste'), wastePct: pct_(usedOf('Waste'), usedOf()) };
  var group = function (keys, of) {
    return keys.map(function (key) {
      var list = created.filter(function (o) { return of(o) === key; });
      return { key: key, orders: list.length, meter: round1_(sum(list, function (o) { return o.meter; })), value: sum(list, function (o) { return o.total; }) };
    });
  };
  var unique = function (list) { return list.filter(function (x, i) { return list.indexOf(x) === i; }); };
  var sales = {
    service: group(['dtf', 'sub'], function (o) { return o.service; }),
    type: group(['retail', 'maklon'], function (o) { return o.type; }),
    source: group(['WhatsApp', 'Datang langsung', 'Toko', 'Moka', 'DTF Pro'], function (o) { return o.source; }),
    top: group(unique(created.map(function (o) { return o.customer_name; })), function (o) { return o.customer_name; }).sort(function (a, b) { return b.value - a.value || (a.key < b.key ? -1 : 1); }).slice(0, 10)
  };
  var lost = data.logs.filter(function (l) { return l.type === 'Loss Sales' && l.counted && inside(l.at); });
  var reasonOf = function (r) { return r.indexOf('Kapasitas penuh') === 0 ? 'Kapasitas penuh' : r; };
  var reasons = unique(lost.map(function (l) { return reasonOf(l.reason); })).map(function (reason) {
    var list = lost.filter(function (l) { return reasonOf(l.reason) === reason; });
    return { reason: reason, count: list.length, value: sum(list, function (l) { return l.value || 0; }) };
  }).sort(function (a, b) { return b.value - a.value || (a.reason < b.reason ? -1 : 1); });
  // Rata-rata menit cetak per meter (mulai sampai selesai cetak), termasuk order DTF Pro.
  var timed = finished.filter(function (o) { return o.started_at && o.finished_at > o.started_at && o.meter > 0 && (o.finished_at - o.started_at) < 2 * 864e5; });
  var perM = function (service) {
    var list = timed.filter(function (o) { return o.service === service; }), m = sum(list, function (o) { return o.meter; });
    return m > 0 ? round1_(sum(list, function (o) { return (o.finished_at - o.started_at) / 60000; }) / m) : null;
  };
  var counted = (data.cycle || []).filter(function (l) { return inside(l.at); });
  var accurate = counted.filter(function (l) { var d = Math.abs(l.counted - l.system); return d < 1e-9 || (l.system > 0 && (d / l.system) * 100 <= 2 + 1e-9); }).length;
  return { summary: summary, machines: machines, ready: ready, quality: quality, sales: sales, loss: { count: lost.length, value: sum(lost, function (l) { return l.value || 0; }), reasons: reasons }, film: film_(data, range),
    printMinPerM: { dtf: perM('dtf'), sub: perM('sub') }, stock: { lines: counted.length, accurate: accurate, pct: pct_(accurate, counted.length) }, material: film_(data, range, data.meterSkus) };
}

// ---------- KPI (sama dengan src/lib/analytics.ts) ----------
var KPI_DEFS = [
  { key: 'revenue', name: 'Revenue', unit: 'rp', dir: 'up', target: null, weight: 20, monthly: true, formula: 'Total nilai order DTF + Sublim (semua sumber, termasuk Moka dan DTF Pro)' },
  { key: 'outDtf', name: 'Output cetak DTF', unit: 'm', dir: 'up', target: null, weight: 15, monthly: true, formula: 'Total meter DTF selesai cetak' },
  { key: 'outSub', name: 'Output cetak Sublim', unit: 'm', dir: 'up', target: null, weight: 10, monthly: true, formula: 'Total meter sublim selesai press' },
  { key: 'waste', name: 'Material waste rate', unit: '%', dir: 'down', target: 8, weight: 15, formula: '(Bahan terpakai - bahan jadi produk) / bahan terpakai, PET film dan kertas' },
  { key: 'reject', name: 'Internal reject rate', unit: '%', dir: 'down', target: 2, weight: 15, formula: 'Meter reject / total meter cetak' },
  { key: 'otd', name: 'On-Time Delivery (OTD)', unit: '%', dir: 'up', target: 95, weight: 10, formula: 'Order siap sesuai janji (deadline atau SLA) / order siap' },
  { key: 'complaint', name: 'Complaint / retur rate', unit: '%', dir: 'down', target: 1, weight: 5, formula: 'Order dikomplain / total order (butuh log komplain)' },
  { key: 'accuracy', name: 'Stock Accuracy', unit: '%', dir: 'up', target: 95, weight: 10, formula: 'Roll / kemasan dengan selisih <= 2% / semua yang dihitung di Cycle Count' }
];
var WORKDAYS_PER_MONTH = 26;
function kpiConfig_(raw) {
  var saved = {};
  try { saved = raw ? JSON.parse(raw) : {}; } catch (e) { saved = {}; }
  var out = {};
  KPI_DEFS.forEach(function (d) {
    var x = saved && typeof saved === 'object' ? saved[d.key] : null;
    var target = x && ('target' in x) ? (typeof x.target === 'number' && isFinite(x.target) && x.target >= 0 ? x.target : null) : d.target;
    var weight = x && typeof x.weight === 'number' && isFinite(x.weight) && x.weight >= 0 ? x.weight : d.weight;
    out[d.key] = { target: target, weight: weight };
  });
  return out;
}
function kpiCheck_(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw err_(400, 'Format KPI tidak valid');
  var out = {};
  Object.keys(v).forEach(function (k) {
    var d = KPI_DEFS.filter(function (x) { return x.key === k; })[0], x = v[k];
    if (!d) throw err_(400, 'KPI "' + k + '" tidak dikenal');
    if (!x || typeof x !== 'object') throw err_(400, 'Format KPI tidak valid');
    var t = x.target, w = x.weight;
    if (t !== null && !(typeof t === 'number' && isFinite(t) && t >= 0 && t < 1e13)) throw err_(400, 'Target ' + d.name + ' harus angka 0 atau lebih, atau kosong');
    if (d.unit === '%' && t !== null && t > 100) throw err_(400, 'Target ' + d.name + ' maksimal 100%');
    if (!(typeof w === 'number' && isFinite(w) && w >= 0 && w <= 100)) throw err_(400, 'Bobot ' + d.name + ' diisi 0 sampai 100');
    out[k] = { target: t, weight: w };
  });
  return JSON.stringify(out);
}
function workDays_(range, now, cal) {
  var n = 0, end = Math.min(range.to, now);
  for (var t = range.from; t < end; t += 864e5) {
    var full = effective_(t, t + 864e5, cal);
    if (full > 0) n += Math.min(1, effective_(t, Math.min(t + 864e5, end), cal) / full);
  }
  return Math.round(n * 100) / 100;
}
function kpis_(s, cfgKpi, days) {
  var mach = function (m) { return s.machines.filter(function (x) { return x.machine === m; })[0]; };
  var actual = { revenue: s.summary.value, outDtf: mach('dtf').meter, outSub: mach('cal').meter, waste: s.material.total > 0 ? round1_(100 - (s.material.yield || 0)) : null,
    reject: s.quality.rejectPct, otd: s.ready.pct, complaint: null, accuracy: s.stock.pct };
  var items = KPI_DEFS.map(function (d) {
    var c = cfgKpi[d.key] || { target: d.target, weight: d.weight }, target = c.target, auto = false;
    if (d.monthly && target !== null) target = Math.round((target / WORKDAYS_PER_MONTH) * days * 10) / 10;
    if (target === null && (d.key === 'outDtf' || d.key === 'outSub')) {
      var cap = mach(d.key === 'outDtf' ? 'dtf' : 'subp').capacity;
      if (cap) { target = round1_((cap * TARGETS.utilMin) / 100); auto = true; }
    }
    if (d.unit === 'rp' && target !== null) target = Math.round(target);
    var v = actual[d.key], status = 'nodata', score = null;
    if (v !== null && v !== undefined) {
      if (target === null) status = 'notarget';
      else if (d.dir === 'up') { status = v >= target ? 'ok' : 'bad'; score = target > 0 ? Math.min(1, v / target) : 1; }
      else { status = v <= target ? 'ok' : 'bad'; score = v <= target ? 1 : v > 0 ? Math.max(0, target / v) : 0; }
    }
    return { key: d.key, name: d.name, unit: d.unit, dir: d.dir, formula: d.formula, weight: c.weight, target: target, auto: auto, actual: v === undefined ? null : v, status: status, score: score === null ? null : Math.round(score * 1000) / 1000 };
  });
  var scored = items.filter(function (i) { return i.score !== null && i.weight > 0; }), w = scored.reduce(function (a, i) { return a + i.weight; }, 0);
  return { items: items, score: w > 0 ? round1_((scored.reduce(function (a, i) { return a + i.weight * i.score; }, 0) / w) * 100) : null, weightUsed: w, weightTotal: items.reduce(function (a, i) { return a + i.weight; }, 0) };
}
// Kelompok waktu grafik: harian = 14 hari sampai tanggal itu; mingguan dan bulanan = per hari; tahunan = per bulan.
function buckets_(period, date, cal) {
  var D = 864e5, r = ranges_(period, date, cal).current, out = [];
  if (period === 'year') {
    var year = Number(date.slice(0, 4));
    for (var m = 0; m < 12; m++) {
      var first = isoDay_(Date.UTC(year, m, 1));
      out.push({ key: first.slice(0, 7), from: dayStart_(first, cal), to: dayStart_(isoDay_(Date.UTC(year, m + 1, 1)), cal) });
    }
  } else {
    for (var t = period === 'day' ? r.from - 13 * D : r.from; t < r.to; t += D) out.push({ key: localDay_(t, cal), from: t, to: t + D });
  }
  return out;
}
function trend_(data, list) {
  var sum = function (items, f) { return items.reduce(function (a, x) { return a + f(x); }, 0); };
  return list.map(function (b) {
    var inside = function (t) { return t !== null && t !== undefined && t >= b.from && t < b.to; };
    var created = data.orders.filter(function (o) { return inside(o.created_at) && o.status !== 'ditolak'; });
    var finished = data.orders.filter(function (o) { return inside(o.finished_at); });
    var meter = function (service) { return round1_(sum(finished.filter(function (o) { return o.service === service; }), function (o) { return o.meter; })); };
    var f = film_(data, b);
    var rejectM = round1_(sum(data.logs.filter(function (l) { return l.type === 'Reject' && inside(l.at); }), function (l) { var m = /([0-9]+(?:\.[0-9]+)?) m /.exec(l.reason); return m ? Number(m[1]) : 0; }));
    return { filmGood: f.good, filmLoss: round1_(f.total - f.good), rejectM: rejectM, key: b.key, orders: created.length, value: sum(created, function (o) { return o.total; }), paid: sum(data.payments.filter(function (p) { return inside(p.at); }), function (p) { return p.amount; }), dtf: meter('dtf'), sub: meter('sub') };
  });
}
function report_(data, period, date, now, cfg) {
  var r = ranges_(period, date, cfg.cal);
  var current = summarize_(data, r.current, now, cfg), previous = summarize_(data, r.previous, now, cfg), kc = data.kpi || kpiConfig_(null);
  var kNow = kpis_(current, kc, workDays_(r.current, now, cfg.cal)), kBefore = kpis_(previous, kc, workDays_(r.previous, now, cfg.cal)), notes = data.notes || [];
  var kpi = { score: kNow.score, previousScore: kBefore.score, weightUsed: kNow.weightUsed, weightTotal: kNow.weightTotal,
    items: kNow.items.map(function (i) {
      var p = kBefore.items.filter(function (x) { return x.key === i.key; })[0];
      var n = notes.filter(function (x) { return x.kpi === i.key; }).sort(function (a, b) { return b.at - a.at; })[0];
      var o = {}; Object.keys(i).forEach(function (k) { o[k] = i[k]; });
      o.previous = p.actual; o.previousTarget = p.target; o.previousStatus = p.status; o.note = n ? { text: n.note, by: n.by, at: n.at } : null;
      return o;
    }) };
  return { period: period, date: date, targets: TARGETS, kpi: kpi,
    from: localDay_(r.current.from, cfg.cal), to: localDay_(r.current.to - 1, cfg.cal), previousFrom: localDay_(r.previous.from, cfg.cal), previousTo: localDay_(r.previous.to - 1, cfg.cal),
    current: current, previous: previous, trend: trend_(data, buckets_(period, date, cfg.cal)),
    trendPrevious: period === 'day' ? null : trend_(data, buckets_(period, localDay_(r.previous.from, cfg.cal), cfg.cal)) };
}
function analytics_(ctx, b) {
  allow_(ctx, ['manager', 'spv', 'fat'], 'analysis');
  var db = ctx.db, period = one_(b, 'period', ['day', 'week', 'month', 'year']), date = str_(b, 'date', 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(date + 'T00:00:00Z'))) throw err_(400, 'Tanggal tidak valid');
  var raw = settings_(db), cfg = planConfig_(raw);
  var start = localDay_(ranges_(period, date, cfg.cal).current.from, cfg.cal);
  var ccPosted = {};
  db.all('cycle_counts').forEach(function (cc) { if (cc.status === 'diposting') ccPosted[cc.cc_no] = cc.closed_at; });
  var data = {
    kpi: kpiConfig_(raw.kpi),
    notes: db.filter('kpi_notes', function (n) { return n.period === period && n.start === start; }).map(function (n) { return { kpi: n.kpi, note: n.note || '', by: n.by_user, at: n.at }; }),
    cycle: db.filter('cycle_lines', function (l) { return ccPosted[l.cc_no] && l.counted_qty !== null && l.counted_qty !== '' && l.system_qty !== null && l.system_qty !== ''; }).map(function (l) { return { at: ccPosted[l.cc_no], system: Number(l.system_qty), counted: Number(l.counted_qty) }; }),
    orders: db.all('orders').slice().sort(function (a, c) { return a.id - c.id; }),
    payments: db.all('payments'), logs: db.all('logs'),
    ledger: db.all('stock_ledger').map(function (l) { return { sku_code: l.sku_code, type: l.type, qty: l.qty || 0, at: l.at, note: l.note }; }),
    filmSkus: db.filter('skus', function (k) { return isMaterial_(k) && k.machine === 'dtf' && k.unit === 'meter'; }).map(function (k) { return k.code; }),
    meterSkus: db.filter('skus', function (k) { return isMaterial_(k) && k.unit === 'meter' && PACKAGE_SKUS.indexOf(k.code) < 0; }).map(function (k) { return k.code; }),
    ready: db.filter('audit_log', function (a) { return a.action === 'pack' || a.action === 'packed'; }).map(function (a) { return { id: Number(a.entity_id), at: a.at }; })
      // Order DTF Pro tidak lewat tombol kemas di SDPHUB: siap = selesai di DTF Pro.
      .concat(db.filter('orders', function (o) { return o.source === 'DTF Pro' && o.finished_at; }).map(function (o) { return { id: o.id, at: o.finished_at }; }))
  };
  data.firstOrderAt = data.orders.length ? data.orders.reduce(function (m, o) { return Math.min(m, o.created_at); }, Infinity) : null;
  return { status: 200, data: report_(data, period, date, Date.now(), cfg) };
}
// Catatan penyebab / tindak lanjut satu KPI pada satu periode (sama dengan src/routes/analytics.ts).
function analyticsNote_(ctx, b) {
  allow_(ctx, ['manager', 'spv', 'fat'], 'analysis');
  var period = one_(b, 'period', ['day', 'week', 'month', 'year']), date = str_(b, 'date', 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(date + 'T00:00:00Z'))) throw err_(400, 'Tanggal tidak valid');
  var kpi = one_(b, 'kpi', KPI_DEFS.map(function (d) { return d.key; })), note = opt_(b, 'note', 500) || '';
  var cfg = planConfig_(settings_(ctx.db)), start = localDay_(ranges_(period, date, cfg.cal).current.from, cfg.cal);
  ctx.db.insert('kpi_notes', { period: period, start: start, kpi: kpi, note: note, by_user: ctx.user.code, at: Date.now() });
  audit_(ctx, 'kpi_note', 'kpi', kpi, { period: period, start: start });
  return { status: 201, data: { ok: true } };
}

// ---------- Report rentang tanggal (sama dengan src/routes/report.ts) ----------
var REPORT_MAX_DAYS = 92;
function rangeReport_(ctx, b) {
  allow_(ctx, ['manager', 'spv', 'fat'], 'laporan');
  var db = ctx.db;
  function day_(k) { var d = str_(b, k, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || isNaN(Date.parse(d + 'T00:00:00Z'))) throw err_(400, 'Tanggal tidak valid'); return d; }
  var first = day_('from'), last = day_('to');
  var length = (Date.parse(last + 'T00:00:00Z') - Date.parse(first + 'T00:00:00Z')) / 864e5 + 1;
  if (length < 1 || length > REPORT_MAX_DAYS) throw err_(400, 'Rentang tanggal 1 sampai ' + REPORT_MAX_DAYS + ' hari, tanggal akhir tidak boleh sebelum tanggal awal');
  var cal = calendar_(settings_(db)), from = Date.parse(first + 'T00:00:00Z') - cal.offsetMin * 60000, to = from + length * 864e5;
  var inside = function (t) { return t !== null && t !== undefined && t !== '' && t >= from && t < to; };
  var dayOf = function (t) { return localDay_(t, cal); };
  var meterOf = function (r) { var m = /([0-9]+(?:\.[0-9]+)?) m /.exec(r); return m ? Number(m[1]) : 0; };
  var orders = db.filter('orders', function (o) { return inside(o.created_at) || inside(o.finished_at); }).sort(function (a, c) { return a.created_at - c.created_at || a.id - c.id; });
  var byId = {}, byNo = {};
  db.all('orders').forEach(function (o) { byId[o.id] = o; });
  orders.forEach(function (o) { byNo[o.order_no] = o; });
  var paid = {};
  db.all('payments').forEach(function (p) { paid[p.order_id] = (paid[p.order_id] || 0) + (p.amount || 0); });
  var pays = db.filter('payments', function (p) { return inside(p.at) && byId[p.order_id]; }).sort(function (a, c) { return a.at - c.at || a.id - c.id; });
  var logs = db.filter('logs', function (l) { return inside(l.at); }).sort(function (a, c) { return a.at - c.at || a.id - c.id; });
  var skus = {};
  db.all('skus').forEach(function (k) { skus[k.code] = k; });
  var usage = db.filter('stock_ledger', function (l) { var k = skus[l.sku_code]; return inside(l.at) && k && isMaterial_(k) && SELISIH_TYPES_.indexOf(l.type) < 0 && ((l.qty || 0) < 0 || l.type === 'Produksi'); }).sort(function (a, c) { return a.at - c.at || a.id - c.id; });
  var adjust = db.filter('stock_ledger', function (l) { return inside(l.at) && skus[l.sku_code] && SELISIH_TYPES_.indexOf(l.type) >= 0 && l.qty; }).sort(function (a, c) { return a.at - c.at || a.id - c.id; });
  return { status: 200, data: {
    from: first, to: last,
    orders: orders.map(function (o) { return { no: o.order_no, day: dayOf(o.created_at), created: o.created_at, started: o.started_at || null, finished: o.finished_at || null, doneDay: o.finished_at ? dayOf(o.finished_at) : null,
      status: o.status, service: o.service, type: o.type, source: o.source, store: o.store || '-', customer: o.customer_name, meter: o.meter, total: o.total, paid: o.source === 'DTF Pro' ? o.total : (paid[o.id] || 0) }; }),
    payments: pays.map(function (p) { var o = byId[p.order_id]; return { day: dayOf(p.at), at: p.at, amount: p.amount, order: o.order_no, service: o.service, store: o.store || '-', source: o.source }; }),
    rejects: logs.filter(function (l) { return l.type === 'Reject'; }).map(function (l) { var o = byNo[l.order_no]; return { day: dayOf(l.at), at: l.at, order: l.order_no, reason: l.reason, meter: meterOf(l.reason), service: o ? o.service : null, store: (o && o.store) || '-' }; }),
    loss: logs.filter(function (l) { return l.type === 'Loss Sales' && l.counted; }).map(function (l) { return { day: dayOf(l.at), at: l.at, order: l.order_no, reason: l.reason, value: l.value || 0 }; }),
    usage: usage.map(function (l) { var k = skus[l.sku_code]; return { day: dayOf(l.at), sku: l.sku_code, name: k.name, unit: k.unit, machine: k.machine, type: l.type, qty: Math.round(-(l.qty || 0) * 1000) / 1000 }; }),
    adjust: adjust.map(function (l) { var k = skus[l.sku_code]; return { day: dayOf(l.at), at: l.at, no: l.ref, sku: l.sku_code, name: k.name, unit: k.unit, machine: k.machine, type: l.type, lot: l.lot_code, qty: round3_(l.qty), note: l.note, by: l.by_user }; }),
    maintenance: maintReport_(db.all('maintenance'), from, to, Date.now(), cal)
  } };
}

// ---------- Laporan Harian (sama dengan src/routes/daily.ts) ----------
var DAILY_VIEWERS_ = ['manager', 'spv', 'op', 'qc', 'cs', 'store', 'fat'];
function daily_(ctx, submit, b) {
  allow_(ctx, submit ? ['op', 'qc', 'spv'] : DAILY_VIEWERS_, 'harian');
  var db = ctx.db;
  function day_(key) { var d = str_(b, key, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || isNaN(Date.parse(d + 'T00:00:00Z'))) throw err_(400, 'Tanggal tidak valid'); return d; }
  var date = !submit && b.from ? day_('from') : day_('date'), last = !submit && b.to ? day_('to') : date;
  var length = (Date.parse(last + 'T00:00:00Z') - Date.parse(date + 'T00:00:00Z')) / 864e5 + 1;
  if (length < 1 || length > 31) throw err_(400, 'Rentang tanggal 1 sampai 31 hari, tanggal akhir tidak boleh sebelum tanggal awal');
  var raw = settings_(db), cal = calendar_(raw);
  if (submit) {
    var shift = Number(one_(b, 'shift', ['1', '2'])), service = one_(b, 'service', ['dtf', 'sub']), note = opt_(b, 'note', 500);
    if (date > localDay_(Date.now(), cal)) throw err_(400, 'Tanggal belum berjalan');
    db.insert('shift_reports', { day: date, shift: shift, service: service, note: note, by_user: ctx.user.code, at: Date.now() });
    audit_(ctx, 'shift_report', 'daily', date, { shift: shift, service: service });
    return { status: 201, data: { ok: true } };
  }
  var shift2 = raw.shift2_start || SHIFT2_DEFAULT, from = dayStart_(date, cal), split = (Number(shift2.slice(0, 2)) * 60 + Number(shift2.slice(3))) * 60000;
  var inside = function (t) { return t >= from && t < from + length * 864e5; };
  var shiftOf = function (t) { return (t - from) % 864e5 < split ? 1 : 2; };
  var orders = {}, users = {}, drive = {};
  db.all('orders').forEach(function (o) { orders[o.id] = o; });
  db.all('users').forEach(function (u) { users[u.id] = u.code; });
  db.all('files').forEach(function (f) { if (f.kind === 'qc_photo') drive[f.key] = f.drive_id; });
  var rejects = db.filter('logs', function (l) { return l.type === 'Reject' && inside(l.at); });
  var checks = db.filter('audit_log', function (a) { return ['qc_pass', 'qc_reject', 'qc'].indexOf(a.action) >= 0 && inside(a.at) && orders[a.entity_id] && a.at >= orders[a.entity_id].created_at; })
    .sort(function (a, c) { return a.at - c.at || a.id - c.id; })
    .map(function (a) {
      var o = orders[a.entity_id];
      var match = rejects.filter(function (x) { return x.order_no === o.order_no && Math.abs(x.at - a.at) < 5000; })[0];
      // Catatan versi lama ('qc') dianggap reject bila ada Log QC pada saat yang sama.
      var isReject = a.action === 'qc_reject' || (a.action === 'qc' && !!match);
      var m = isReject && match ? /([0-9]+(?:\.[0-9]+)?) m /.exec(match.reason) : null;
      return { order_no: o.order_no, resi: o.track_code, customer: o.customer_name, service: o.service, meter: o.meter, result: isReject ? 'reject' : 'lolos', rejectM: isReject && match ? Number(m ? m[1] : 0) : null, by: users[a.user_id] || null, at: a.at, shift: shiftOf(a.at), day: localDay_(a.at, cal) };
    });
  // Rekap otomatis: semua order yang selesai produksi hari ini, ditambah hasil QC-nya.
  var items = {}, list = [];
  function item(no, base) { if (!items[no]) { items[no] = base; list.push(base); } return items[no]; }
  db.filter('orders', function (o) { return o.finished_at !== null && inside(o.finished_at); }).sort(function (a, c) { return a.finished_at - c.finished_at || a.id - c.id; }).forEach(function (o) {
    item(o.order_no, { order_no: o.order_no, resi: o.track_code, customer: o.customer_name, service: o.service, meter: o.meter, finishedAt: o.finished_at, result: 'menunggu', rejectM: null, by: null, at: null });
  });
  checks.forEach(function (x) {
    var it = item(x.order_no, { order_no: x.order_no, resi: x.resi, customer: x.customer, service: x.service, meter: x.meter, finishedAt: null, result: 'menunggu', rejectM: null, by: null, at: null });
    it.result = x.result; it.by = x.by; it.at = x.at;
    if (x.rejectM !== null) it.rejectM = (it.rejectM || 0) + x.rejectM;
  });
  list.forEach(function (i) {
    i.done = i.finishedAt === null ? i.at : i.finishedAt;
    if (i.at !== null && i.finishedAt !== null && i.finishedAt > i.at) i.result = 'menunggu';
    i.shift = shiftOf(i.done);
    i.day = localDay_(i.done, cal);
  });
  list.sort(function (a, c) { return a.done - c.done || (a.order_no < c.order_no ? -1 : 1); });
  var sent = db.filter('shift_reports', function (s) { return s.day >= date && s.day <= last; }).sort(function (a, c) { return a.id - c.id; });
  return { status: 200, data: {
    date: date, from: date, to: last, shift2Start: shift2, checks: checks, items: list,
    submissions: sent.filter(function (s, i) { return !sent.slice(i + 1).some(function (x) { return x.day === s.day && x.shift === s.shift && x.service === s.service; }); }).map(function (s) { return { day: s.day, shift: s.shift, service: s.service, note: s.note, by: s.by_user, at: s.at }; }),
    morning: db.filter('qc_reports', function (r) { return r.day >= date && r.day <= last; }).sort(function (a, c) { return a.day < c.day ? -1 : a.day > c.day ? 1 : a.id - c.id; }).map(function (r) {
      return { id: r.id, day: r.day, machine: r.machine, status: r.status, by: r.by_user, at: r.at, approvedBy: r.approved_by, leaderNote: r.leader_note || '', ng: JSON.parse(r.ng), note: r.note || '', action: r.action || '', photos: JSON.parse(r.photos).map(function (p) { return { label: p.label, key: p.key, drive: drive[p.key] || null }; }) };
    })
  } };
}

// ---------- Database customer (sama dengan src/routes/customers.ts) ----------
var PAGE_SIZE = 50;
function activeSince_(today) { return (Number(today.slice(0, 4)) - 1) + today.slice(4); }
function need_(ctx, roles, pages) {
  var u = ctx.user;
  if (u.role === 'master') return;
  var own = pages_(ctx.db, u.role);
  if (roles.indexOf(u.role) < 0 || !pages.some(function (p) { return own.indexOf(p) >= 0; })) throw err_(403, 'Tidak punya hak akses');
}
function dateOf_(v) { return typeof v === 'string' && /^(19|20)\d\d-\d\d-\d\d$/.test(v) ? v : null; }
function intOf_(v) { return typeof v === 'number' && v % 1 === 0 && v >= 0 && v < 1e13 ? v : null; }
// Segmen: internal = toko sendiri, external = customer luar. Sales type: maklon/retail. Basis harga: per meter/per ukuran.
var CUST_ENUM = { segment: ['internal', 'external'], sales_type: ['maklon', 'retail'], pricing: ['meter', 'ukuran'] };
function custEnum_(v, k) { return typeof v === 'string' && CUST_ENUM[k].indexOf(v) >= 0 ? v : null; }
function customers_(ctx, action, b) {
  var db = ctx.db;
  if (action === 'pick') {
    // Daftar ringkas semua customer untuk Input Order. Pencarian (tahan salah ketik) berjalan di browser agar instan.
    need_(ctx, ['crm', 'cs', 'store', 'spv', 'manager', 'fat'], ['input', 'pelanggan']);
    var since = activeSince_(localDay_(Date.now(), calendar_(settings_(db))));
    var cols = ['id', 'code', 'name', 'wa', 'city', 'kind', 'segment', 'sales_type', 'pricing', 'last_visit', 'active'];
    return { status: 200, data: { cols: cols, rows: db.all('customers').filter(function (c) { return c.status !== 'ditolak'; }).map(function (c) {
      var d = c.last_visit || c.since;
      return [c.id, c.code, c.name, c.wa || '', c.city || null, c.kind || null, c.segment || null, c.sales_type || null, c.pricing || null, d || null, d && d >= since ? 1 : 0];
    }) } };
  }
  if (action === 'search') {
    need_(ctx, ['crm', 'cs', 'store', 'spv', 'manager', 'fat'], ['pelanggan', 'input']);
    var q = String(opt_(b, 'q', 100) || '').toLowerCase(), status = one_({ status: b.status === undefined ? 'all' : b.status }, 'status', ['all', 'active', 'inactive']);
    var kind = one_({ kind: b.kind === undefined ? 'all' : b.kind }, 'kind', ['all', 'B2B', 'B2C', 'none']), category = opt_(b, 'category', 60);
    var segment = one_({ segment: b.segment === undefined ? 'all' : b.segment }, 'segment', ['all', 'internal', 'external']);
    var page = typeof b.page === 'number' && b.page % 1 === 0 && b.page >= 0 ? b.page : 0;
    var limit = activeSince_(localDay_(Date.now(), calendar_(settings_(db))));
    var all = db.all('customers');
    var isActive = function (c) { var d = c.last_visit || c.since; return !!d && d >= limit; };
    var found = all.filter(function (c) {
      if (q && c.name.toLowerCase().indexOf(q) < 0 && c.code.toLowerCase().indexOf(q) < 0 && String(c.wa || '').indexOf(q) < 0) return false;
      if (status !== 'all' && isActive(c) !== (status === 'active')) return false;
      if (kind === 'none' ? !!c.kind : kind !== 'all' && c.kind !== kind) return false;
      if (segment !== 'all' && (c.segment === 'internal' ? 'internal' : 'external') !== segment) return false;
      return !category || c.category === category;
    }).sort(function (a, c) { var x = a.name.toLowerCase(), y = c.name.toLowerCase(); return x < y ? -1 : x > y ? 1 : a.id - c.id; });
    var categories = [];
    all.forEach(function (c) { if (c.category && categories.indexOf(c.category) < 0) categories.push(c.category); });
    var count = function (f) { return all.filter(f).length; };
    return { status: 200, data: {
      total: found.length, page: page, size: PAGE_SIZE,
      rows: found.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(function (c) {
        return { id: c.id, code: c.code, name: c.name, wa: c.wa || '', source: c.source, status: c.status, kind: c.kind, category: c.category, email: c.email, city: c.city, address: c.address, since: c.since, last_visit: c.last_visit, visits: c.visits, spending: c.spending, segment: c.segment || null, sales_type: c.sales_type || null, pricing: c.pricing || null, active: isActive(c) ? 1 : 0 };
      }),
      summary: { total: all.length, active: count(isActive), b2b: count(function (c) { return c.kind === 'B2B'; }), b2c: count(function (c) { return c.kind === 'B2C'; }), nophone: count(function (c) { return !c.wa; }), internal: count(function (c) { return c.segment === 'internal'; }) },
      categories: categories.sort()
    } };
  }
  if (action === 'bulk') {
    need_(ctx, ['crm', 'spv'], ['pelanggan']);
    if (!Array.isArray(b.rows) || !b.rows.length || b.rows.length > 500) throw err_(400, 'Kirim 1 sampai 500 baris');
    var byName = {}, byCode = {}, next = 0;
    db.all('customers').forEach(function (c) {
      var k = c.name.toLowerCase(); if (!byName[k]) byName[k] = c;
      byCode[String(c.code).toUpperCase()] = c;
      var m = /^CUS-(\d+)$/.exec(c.code); if (m) next = Math.max(next, Number(m[1]));
    });
    var rows = db.all('customers'), at = rows.reduce(function (a, r) { return Math.max(a, r._row); }, 1), id = rows.reduce(function (a, r) { return Math.max(a, r.id); }, 0);
    var parsed = b.rows.map(function (raw) {
      var text = function (k, size) { return (typeof raw[k] === 'string' ? raw[k].trim().slice(0, size) : '') || null; };
      // Kode opsional (mis. shipping code toko UPG-01). Kosong = CUS-xxxxx otomatis.
      var code = typeof raw.code === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{1,19}$/.test(raw.code.trim()) ? raw.code.trim().toUpperCase() : null;
      return { code: code, name: str_(raw, 'name', 150).replace(/\s+/g, ' '), wa: text('wa', 40), email: text('email', 150), city: text('city', 80), address: text('address', 250), since: dateOf_(raw.since), last_visit: dateOf_(raw.last_visit), visits: intOf_(raw.visits), spending: intOf_(raw.spending), kind: text('kind', 3), category: text('category', 60), segment: custEnum_(raw.segment, 'segment'), sales_type: custEnum_(raw.sales_type, 'sales_type'), pricing: custEnum_(raw.pricing, 'pricing') };
    });
    var changed = [], fresh = [], added = 0, updated = 0;
    parsed.forEach(function (v) {
      var have = (v.code && byCode[v.code]) || byName[v.name.toLowerCase()];
      if (have) {
        if (v.code && byCode[v.code] && byCode[v.code] !== have) v.code = null; // kode sudah dipakai customer lain
        if (v.code && v.code !== have.code) { delete byCode[String(have.code).toUpperCase()]; byCode[v.code] = have; }
        Object.keys(v).forEach(function (k) {
          if (k === 'name' || v[k] === null) return;
          if (k === 'last_visit' && have.last_visit && have.last_visit > v[k]) return;
          have[k] = v[k];
        });
        if (changed.indexOf(have) < 0 && fresh.indexOf(have) < 0) changed.push(have);
        updated++;
      } else {
        var rec = { _row: ++at, id: ++id, code: v.code || 'CUS-' + ('0000' + (++next)).slice(-Math.max(5, String(next).length)), source: 'Database DTF', status: 'aktif', verified_by: null, verified_at: null, created_at: Date.now() };
        Object.keys(v).forEach(function (k) { if (k !== 'code') rec[k] = v[k]; });
        byCode[rec.code] = rec;
        if (rec.wa === null) rec.wa = '';
        rows.push(rec); fresh.push(rec); byName[v.name.toLowerCase()] = rec; added++;
      }
    });
    db.flush('customers', changed);
    db.flush('customers', fresh);
    audit_(ctx, 'customers_bulk', 'customer', null, { added: added, updated: updated });
    return { status: 201, data: { ok: true, added: added, updated: updated } };
  }
  need_(ctx, ['crm', 'cs', 'spv'], ['pelanggan']);
  if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > PAGE_SIZE || !b.ids.every(function (x) { return typeof x === 'number' && x % 1 === 0; })) throw err_(400, 'Pilih 1 sampai 50 customer');
  var set = {};
  if (b.kind !== undefined) set.kind = b.kind ? one_(b, 'kind', ['B2B', 'B2C']) : null;
  if (b.category !== undefined) set.category = opt_(b, 'category', 60);
  Object.keys(CUST_ENUM).forEach(function (k) { if (b[k] !== undefined) set[k] = b[k] ? one_(b, k, CUST_ENUM[k]) : null; });
  if (b.ids.length === 1) {
    if (b.name !== undefined) set.name = str_(b, 'name', 150);
    if (b.wa !== undefined) set.wa = opt_(b, 'wa', 40) || '';
    if (b.city !== undefined) set.city = opt_(b, 'city', 80);
  }
  if (!Object.keys(set).length) throw err_(400, 'Tidak ada perubahan');
  var targets = b.ids.map(function (cid) { var c = db.find('customers', function (x) { return x.id === cid; }); if (!c) throw err_(404, 'Customer tidak ditemukan'); return c; });
  targets.forEach(function (c) { db.update('customers', c, set); });
  audit_(ctx, 'customers_updated', 'customer', null, { ids: b.ids });
  return { status: 200, data: { ok: true } };
}

// ---------- Order ----------
function buildItems_(b, s) {
  if (b.service === 'dtfr') {
    var items = [];
    Object.keys(RETAIL).forEach(function (k) {
      var d = RETAIL[k], n = Number((b.qty || {})[k] || 0);
      if (n === 0) return;
      if (n % 1 !== 0 || n < 0 || n > 100000) throw err_(400, 'Jumlah pcs harus bilangan bulat positif');
      var best = Infinity;
      [[d.w, d.l], [d.l, d.w]].forEach(function (p) { var per = Math.floor(CANVAS_CM / p[0]); if (per > 0) best = Math.min(best, Math.ceil(n / per) * p[1]); });
      items.push({ name: k, qty: n, unit: 'pcs', price: d.p[n <= 11 ? 0 : n <= 36 ? 1 : 2], meter: best / 100 });
    });
    if (!items.length) throw err_(400, 'Isi jumlah minimal satu ukuran');
    return items;
  }
  var m = Number(b.meter);
  if (!(m > 0) || m > 100000 || Math.abs(Math.round(m * 100) - m * 100) > 1e-6) throw err_(400, 'Panjang harus lebih dari 0 meter, maksimal 2 angka desimal');
  if (b.service === 'dtfm') {
    if (!s.priceDtf) throw err_(400, 'Harga DTF maklon belum diatur');
    return [{ name: 'DTF maklon per meter', qty: m, unit: 'meter', price: s.priceDtf, meter: m }];
  }
  var w = WIDTHS.filter(function (x) { return x[0] === b.width; })[0];
  if (!w) throw err_(400, 'Pilih lebar kain');
  if (!s[w[0]]) throw err_(400, 'Harga sublim untuk lebar ini belum diatur di Pengaturan');
  return [{ name: 'Sublim print + press, ' + w[1].toLowerCase(), qty: m, unit: 'meter', price: s[w[0]], meter: m }];
}
// Nomor nota Moka (opsional) untuk mencocokkan pembayaran dengan penjualan di Moka POS.
function mokaRef_(b) {
  var v = b.moka_ref == null ? '' : String(b.moka_ref).trim().toUpperCase();
  if (!v) return null;
  if (!/^[A-Z0-9][A-Z0-9\/._-]{0,39}$/.test(v)) throw err_(400, 'Nomor nota Moka maksimal 40 huruf/angka tanpa spasi');
  return v;
}
function paidOf_(db, id) { return db.filter('payments', function (p) { return p.order_id === id; }).reduce(function (a, p) { return a + p.amount; }, 0); }
function release_(db, o) {
  if (['cek', 'bayar'].indexOf(o.status) < 0 || paidOf_(db, o.id) < o.total) return false; // 'cek' hanya untuk order lama
  // Order dari Moka tanpa file desain tetap masuk antrian (sama dengan Input Order tanpa berkas); CS boleh melengkapi file kapan saja sebelum cetak.
  db.update('orders', o, { status: 'antrian', approved_at: Date.now() });
  return true;
}
// Deadline: tanggal, boleh diikuti jam (WITA).
var DEADLINE_RE = /^\d{4}-\d{2}-\d{2}( ([01]\d|2[0-3]):[0-5]\d)?$/;
function deadline_(b) {
  var d = opt_(b, 'deadline', 16);
  if (d && !DEADLINE_RE.test(d)) throw err_(400, 'Format deadline tidak valid');
  return d;
}
// Resi untuk customer: 10 karakter acak tanpa I, L, O, U.
function newResi_() {
  var chars = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  var s = sha256Bytes_(utf8_(Utilities.getUuid() + Utilities.getUuid())).slice(0, 10).map(function (x) { return chars.charAt(x & 31); }).join('');
  return 'RS-' + s.slice(0, 5) + '-' + s.slice(5);
}
// Area desain order Moka retail yang ukurannya tidak dikenal (DTF HURUF, DTF CUSTOM): diisi CS dalam meter. Maklon mengikuti nota (ditagih).
function designOf_(o, input) {
  if (input === undefined || input === null || input === '') return o.meter;
  if (o.type === 'maklon') throw err_(400, 'Area desain maklon mengikuti qty nota Moka. Ubah qty di Moka.');
  var m = Number(input);
  if (!(isFinite(m) && m > 0 && m <= 1000 && Math.abs(Math.round(m * 100) - m * 100) < 1e-6)) throw err_(400, 'Area desain diisi meter lebih dari 0, maksimal 2 angka desimal');
  return round2_(m);
}
// Peringatan saat mulai cetak DTF: bahan yang belum dipasang tidak akan terpotong otomatis di Selesai cetak.
function startWarnings_(db) {
  var warn = [], filmCodes = filmSkus_(db);
  if (!loadedRoll_(db, false) && db.find('lots', function (l) { return l.status === 'tersedia' && filmCodes.indexOf(l.sku_code) >= 0; })) warn.push('Roll PET film belum dipasang di mesin (Panel PET film > Loading roll)');
  var main = mainCodes_(db, 'dtf'), loaded = loadedSupplies_(db, false);
  var sup = supplySkus_(db).filter(function (k) { return k.machine === 'dtf' && main.indexOf(k.code) < 0 && k.code !== 'SDP-DTF-CLN-01'; });
  var noRate = sup.filter(function (k) { return !(Number(k.use_per_m) > 0); }).map(function (k) { return k.name; });
  var notLoaded = sup.filter(function (k) { return Number(k.use_per_m) > 0 && !loaded[k.code]; }).map(function (k) { return k.name; });
  if (noRate.length) warn.push('Pakai per m belum diisi di Master SKU: ' + noRate.join(', '));
  if (notLoaded.length) warn.push('Belum dipasang di mesin: ' + notLoaded.join(', '));
  return warn;
}
function checkFile_(ctx, key, kind) {
  var f = ctx.db.find('files', function (x) { return x.key === key && x.kind === kind && x.confirmed === 1 && x.uploaded_by === ctx.user.id; });
  if (!f) throw err_(400, 'Berkas unggahan tidak ditemukan');
}

function createOrder_(ctx, b) {
  allow_(ctx, ['cs', 'store'], 'input');
  var db = ctx.db, u = ctx.user;
  var requestKey = str_(b, 'request_key', 64);
  var type = one_(b, 'type', ['retail', 'maklon']);
  var service = one_(b, 'service', ['dtfr', 'dtfm', 'sub']);
  var source = u.role === 'store' ? 'Toko' : one_(b, 'source', ['WhatsApp', 'Datang langsung', 'Toko']);
  var fileRef = opt_(b, 'file_ref', 300) || '', fileKey = opt_(b, 'file_key', 200), deadline = deadline_(b);
  // Semua order lunas dulu baru dicetak. Lunas dikonfirmasi FAT, bukan saat input.
  if (b.paid_method != null || b.pay_term != null) throw err_(400, 'Pembayaran dikonfirmasi FAT setelah customer membayar, bukan saat input order');
  var dup = db.find('orders', function (o) { return o.request_key === requestKey; });
  if (dup) return { status: 201, data: { id: dup.id, order_no: dup.order_no, track_code: dup.track_code, duplicate: true } };
  if (fileKey) checkFile_(ctx, fileKey, 'artwork');
  var raw = settings_(db);
  var items = buildItems_(b, numeric_(raw));
  var total = Math.round(items.reduce(function (a, i) { return a + i.price * i.qty; }, 0));
  var meter = round2_(items.reduce(function (a, i) { return a + i.meter; }, 0));
  // Area desain (meter) ditagihkan; area print (film) yang memotong PET film.
  var files = filesOf_(b, items), film = printOf_(service === 'sub' ? 'sub' : 'dtf', meter, filmOf_(service === 'sub' ? 'sub' : 'dtf', meter, files, numeric_(raw)), b.print_m);
  // Order sublim memilih kain (bila SKU kain sudah terdaftar) agar roll bisa direkomendasikan.
  var fabric = null;
  if (service === 'sub') {
    var fabrics = candidates_(db.all('skus'), 'cal', null);
    fabric = opt_(b, 'fabric_sku', 30);
    if (fabric && fabrics.indexOf(fabric) < 0) throw err_(400, 'Kain tidak dikenal');
    if (!fabric && fabrics.length) throw err_(400, 'Pilih bahan kain');
  }
  // Order hanya diterima bila jadwal masih cukup (deadline, atau SLA standar bila kosong).
  var capacity = evaluate_(db, raw, service === 'sub' ? 'sub' : 'dtf', film, deadline);
  if (!capacity.fits) throw err_(409, capacity.message);
  var customerId = null, name, wa;
  if (b.customer_code) {
    var code = str_(b, 'customer_code', 40);
    var cu = db.find('customers', function (c) { return c.code === code; });
    if (!cu || cu.status === 'ditolak') throw err_(400, 'Pelanggan tidak ditemukan atau dinonaktifkan');
    customerId = cu.id; name = cu.name; wa = cu.wa;
  } else {
    name = str_(b, 'name', 150); wa = str_(b, 'wa', 40);
    if (type === 'maklon') {
      var n = db.filter('customers', function (c) { return c.code.indexOf('BR-') === 0; }).length;
      customerId = db.insert('customers', { code: 'BR-' + ('000' + (n + 1)).slice(-4), name: name, wa: wa, source: 'Customer baru', status: 'aktif', kind: 'B2B', created_at: Date.now() }).id;
    }
  }
  var t = Date.now(), svc = service === 'sub' ? 'sub' : 'dtf', track = newResi_();
  // Order baru dihitung sebagai kunjungan, sehingga customer tetap aktif.
  if (customerId) { var visitor = db.find('customers', function (c) { return c.id === customerId; }); if (visitor) db.update('customers', visitor, { last_visit: localDay_(t, calendar_(raw)) }); }
  var id = db.all('orders').reduce(function (m, o) { return Math.max(m, o.id); }, 0) + 1;
  var orderNo = 'SDP-' + localDay_(t, calendar_(raw)).slice(2).replace(/-/g, '') + '-' + ('00' + id).slice(-Math.max(3, String(id).length));
  db.insert('orders', {
    id: id, order_no: orderNo, track_code: track, type: type, service: svc, customer_id: customerId, customer_name: name, wa: wa, source: source,
    store: source === 'Toko' ? u.store || opt_(b, 'store', 100) || 'Toko' : null, items: JSON.stringify(items), meter: meter, total: total, file_ref: fileRef, file_key: fileKey,
    deadline: deadline, note: opt_(b, 'note', 500), status: 'bayar', stage: svc === 'dtf' ? 'dtf' : 'subp', priority: 0, created_by: u.code, created_at: t, request_key: requestKey, fabric_sku: fabric, files: files, film_m: film
  });
  audit_(ctx, 'order_created', 'order', id);
  var bk = bkAutoLink_(db, db.find('orders', function (x) { return x.id === id; }), u.code);
  return { status: 201, data: { id: id, order_no: orderNo, track_code: track, total: total, meter: meter, film: film, booking: bk } };
}

function orderAction_(ctx, id, action, b) {
  var db = ctx.db, u = ctx.user, now = Date.now();
  var rules = {
    'file-check': [['op', 'spv'], 'produksi'], revise: [['cs', 'spv'], 'cs'], complete: [['cs', 'spv'], 'cs'], reject: [['cs', 'spv'], 'cs'], payments: [['cs', 'fat'], 'bayar'],
    priority: [['spv'], 'produksi'], start: [['op', 'spv'], 'produksi'], finish: [['op', 'spv'], 'produksi'], cure: [['op', 'spv'], 'produksi'],
    qc: [['op', 'qc', 'spv'], 'qc'], pack: [['op', 'qc', 'spv'], 'qc'], handover: [['cs', 'spv', 'gudang'], 'serah']
  };
  var rule = rules[action];
  if (!rule) throw err_(404, 'Endpoint tidak ditemukan');
  allow_(ctx, rule[0], rule[1]);
  var o = db.find('orders', function (x) { return x.id === id; });
  if (!o || (u.role === 'store' && o.created_by !== u.code)) throw err_(404, 'Order tidak ditemukan');
  if (o.source === 'DTF Pro' && dtfproMaster_()) throw err_(409, 'Order ' + o.order_no + ' dari DTF Pro: input, mulai cetak, dan selesai dikerjakan di DTF Pro. SDPHUB hanya menampilkan.');
  function done(data, status) { audit_(ctx, action === 'qc' ? (b.pass === true ? 'qc_pass' : 'qc_reject') : action, 'order', o.id); return { status: status || 200, data: data || { ok: true } }; }
  function need(cond, msg) { if (!cond) throw err_(409, msg); }

  if (action === 'file-check') {
    var ok = b.ok === true;
    if (ok && !(Array.isArray(b.checks) && b.checks.length === FILE_CHECK_COUNT && b.checks.every(function (x) { return x === true; }))) throw err_(400, 'Centang semua butir, atau tandai tidak layak');
    var issue = ok ? null : str_(b, 'issue', 500);
    need(o.status === 'cek', 'Order tidak sedang menunggu cek file');
    db.update('orders', o, { status: ok ? 'bayar' : 'revisi', issue: issue });
    return done({ ok: true, released: ok ? release_(db, o) : false });
  }
  if (action === 'revise') {
    var ref = str_(b, 'file_ref', 300), key = opt_(b, 'file_key', 200);
    need(o.status === 'revisi', 'Order tidak sedang menunggu revisi');
    if (key) checkFile_(ctx, key, 'artwork');
    db.update('orders', o, { status: 'cek', file_ref: ref, file_key: key, issue: null });
    return done();
  }
  if (action === 'reject') {
    var reason = one_(b, 'reason', ['Harga tidak cocok', 'Customer batal', 'Deadline tidak terkejar', 'Bahan habis', 'Double input']);
    need(['cek', 'revisi', 'bayar'].indexOf(o.status) >= 0, 'Order sudah masuk produksi dan tidak dapat ditolak');
    db.update('orders', o, { status: 'ditolak' });
    db.insert('logs', { order_no: o.order_no, type: 'Loss Sales', reason: reason, value: o.total, counted: reason === 'Double input' ? 0 : 1, by_user: u.code, at: now });
    return done({ ok: true, paid: paidOf_(db, o.id) });
  }
  if (action === 'payments') {
    var amount = num_(b, 'amount');
    if (amount % 1 !== 0) throw err_(400, 'Nominal rupiah harus bilangan bulat');
    var method = one_(b, 'method', ['Transfer', 'QRIS', 'Tunai']), rk = str_(b, 'request_key', 64);
    var mokaRef = mokaRef_(b);
    if (db.find('payments', function (p) { return p.request_key === rk; })) return { status: 201, data: { ok: true, duplicate: true, released: false } };
    need(o.status !== 'ditolak', 'Order sudah ditolak');
    var left = o.total - paidOf_(db, o.id);
    need(amount <= left, 'Nominal melebihi sisa tagihan (' + left + ')');
    var pay = db.insert('payments', { order_id: o.id, amount: amount, method: method, by_user: u.code, at: now, request_key: rk, moka_ref: mokaRef });
    if (mokaRef) { var mn = db.find('moka_notes', function (x) { return x.payment_no === mokaRef && !x.payment_id; }); if (mn) db.update('moka_notes', mn, { payment_id: pay.id }); }
    return done({ ok: true, released: release_(db, o) }, 201);
  }
  if (action === 'complete') {
    // Ubah order Moka sebelum dicetak: file desain, jumlah file, area desain (retail tanpa ukuran), area print, deadline, customer.
    need(o.source === 'Moka', 'Order ini tidak menunggu dilengkapi');
    need(['bayar', 'antrian'].indexOf(o.status) >= 0 && !o.started_at, 'Order sudah diproses');
    var cref = str_(b, 'file_ref', 300), ckey = opt_(b, 'file_key', 200);
    if (ckey) checkFile_(ctx, ckey, 'artwork');
    var cs = numeric_(settings_(db)), cfiles = filesOf_({ files: b.files, service: o.type === 'maklon' ? 'dtfm' : 'dtfr' }, JSON.parse(o.items));
    var cmeter = designOf_(o, b.design_m);
    // Area print: isian CS; bila area desain berubah tanpa isian, area print = area desain (sama dengan isi otomatis Moka).
    var cfilm = b.print_m != null && b.print_m !== '' ? printOf_('dtf', cmeter, filmOf_('dtf', cmeter, cfiles, cs), b.print_m) : cmeter !== o.meter ? cmeter : (o.film_m == null ? o.meter : o.film_m);
    var cpatch = { file_ref: cref, file_key: ckey, files: cfiles, meter: cmeter, film_m: cfilm, deadline: deadline_(b) };
    // Area desain sudah diisi CS: tanda "ukuran belum dikenal" dari isi otomatis Moka dihapus.
    var cbase = b.design_m != null && b.design_m !== '' ? String(o.note || '').replace(' · ' + MOKA_NO_AREA_, '') : o.note;
    var cnote = opt_(b, 'note', 300);
    cpatch.note = cnote ? (cbase ? cbase + ' · ' : '') + cnote : cbase;
    if (b.customer_code) {
      var ccode = str_(b, 'customer_code', 40), ccu = db.find('customers', function (c) { return c.code === ccode; });
      if (!ccu || ccu.status === 'ditolak') throw err_(400, 'Pelanggan tidak ditemukan atau dinonaktifkan');
      cpatch.customer_id = ccu.id; cpatch.customer_name = ccu.name; cpatch.wa = ccu.wa;
    }
    db.update('orders', o, cpatch);
    return done({ ok: true, released: release_(db, o) });
  }
  if (action === 'priority') {
    need(o.status === 'antrian', 'Hanya order di antrian yang dapat diprioritaskan');
    db.update('orders', o, { priority: b.on ? 1 : 0 });
    return done();
  }
  var busy = function (x) { return x.status === 'produksi' || (x.status === 'curing' && !x.finished_at); };
  if (action === 'start') {
    need(o.status === 'antrian', 'Order tidak berada di antrian');
    need(paidOf_(db, o.id) >= o.total, 'Order belum lunas');
    var day = localDay_(now, calendar_(settings_(db)));
    var reports = db.filter('qc_reports', function (r) { return r.machine === o.stage && r.day === day; });
    need(reports.length && reports[reports.length - 1].status === 'siap', 'QC pagi mesin ini belum disetujui leader');
    need(!db.find('orders', function (x) { return x.stage === o.stage && busy(x); }), 'Mesin masih mengerjakan order lain');
    var mt = openMaint_(db, o.stage);
    if (mt) throw err_(409, 'Mesin sedang maintenance (' + mt.mt_no + ': ' + mt.cause + '). Tekan Selesai maintenance dulu.');
    need(o.stage !== 'dtf' || o.rework_m > 0 || (o.film_m == null ? o.meter : o.film_m) > 0, 'Area print order ini masih 0 m. CS isi area desain di Customer Service Desk (Ubah order Moka).');
    db.update('orders', o, { status: 'produksi', started_at: now });
    return done({ ok: true, stage: o.stage, warn: o.stage === 'dtf' ? startWarnings_(db) : [] });
  }
  if (action === 'finish') {
    var process = null;
    if (o.stage === 'subp') need(o.status === 'produksi', 'Order tidak sedang dicetak');
    else if (o.stage === 'dtf') {
      // Selesai cetak lalu curing (finished_at terisi). Status 'curing' tanpa finished_at = order lama yang belum dipotong filmnya.
      if (o.status === 'curing' && o.finished_at) throw err_(409, 'Order sedang curing. Tekan Selesai curing.');
      need(o.status === 'produksi' || o.status === 'curing', 'Order tidak sedang dicetak di mesin DTF');
    }
    else {
      need(o.status === 'produksi', 'Order tidak sedang dipress');
      var temp = num_(b, 'temp'), sec = num_(b, 'seconds');
      process = temp + ' °C, ' + sec + ' detik';
    }
    // Hasil cetak DTF: FG (semua bagus), reject sebagian (cm area reject), atau reject total.
    // Bagian reject dipindah dari yield ke Reject dan order yang sama kembali ke antrian cetak ulang, tanpa tagihan baru.
    var meterNow = o.rework_m == null ? o.meter : o.rework_m;
    var result = b.result == null ? 'fg' : String(b.result);
    if (['fg', 'partial', 'total'].indexOf(result) < 0) throw err_(400, 'Pilihan hasil tidak valid');
    if (result !== 'fg' && o.stage !== 'dtf') throw err_(400, 'Pilihan hasil reject saat selesai cetak hanya untuk DTF');
    var rejectM = 0, why = null;
    if (result !== 'fg') {
      why = str_(b, 'reason', 200);
      rejectM = result === 'total' ? meterNow : round3_(filmCm_(b.reject_cm, 'Area reject') / 100);
      if (!(rejectM > 0)) throw err_(400, 'Isi area reject (cm)');
      if (result === 'partial' && rejectM >= meterNow - 1e-9) throw err_(400, 'Area reject sebagian harus kurang dari ' + round3_(meterNow * 100) + ' cm. Pilih Reject total bila semua reject.');
    }
    // DTF tanpa daftar roll: potong otomatis dari roll PET film yang terpasang (yield = area desain, margin cetak = sisanya).
    var manual = Array.isArray(b.materials) && b.materials.length > 0;
    // Printer sublim tanpa daftar roll: potong kertas sublim dari roll terpasang sepanjang meter order.
    var auto = manual ? null : o.stage === 'dtf' ? consumeLoaded_(ctx, o) : o.stage === 'subp' ? consumeLoadedPaper_(ctx, o) : null;
    var rolls = auto ? 1 : consumeForOrder_(ctx, o, b.materials);
    // Press: kertas pelindung terpasang berkurang per meter press (baseline di Master SKU).
    if (o.stage === 'cal') followMachine_(ctx, 'cal', meterNow, o.order_no);
    if (result !== 'fg') {
      var rlabel = result === 'total' ? 'Reject total' : 'Reject sebagian';
      reclassify_(ctx, o.order_no, 'Reject', rejectM, rlabel + ' saat selesai cetak: ' + why + ' · Customer: ' + o.customer_name);
      db.insert('logs', { order_no: o.order_no, type: 'Reject', reason: (rlabel + ' ' + round3_(rejectM * 100) + ' cm dari ' + round3_(meterNow * 100) + ' cm, dicetak ulang: ' + why + ' · Customer: ' + o.customer_name).slice(0, 500), value: null, counted: 0, by_user: u.code, at: now });
      // Order yang sama kembali ke antrian, hanya area reject yang dicetak ulang. Pembayaran tidak berubah.
      db.update('orders', o, { status: 'antrian', approved_at: now, rework_m: rejectM, finished_at: now });
      return done({ ok: true, next: 'cetak_ulang', result: result, reject_m: rejectM, rolls: rolls, film: auto });
    }
    if (o.stage === 'dtf' && o.status === 'produksi') {
      // Hasil aman: lanjut curing. Mesin DTF bebas untuk order berikutnya; Selesai curing baru masuk QC.
      db.update('orders', o, { status: 'curing', finished_at: now });
      return done({ ok: true, next: 'curing', rolls: rolls, film: auto });
    }
    var next = o.stage === 'subp' ? 'press' : 'qc';
    db.update('orders', o, o.stage === 'subp' ? { status: 'antrian', stage: 'cal' } : { status: 'qc', process: process, finished_at: now });
    return done({ ok: true, next: next, rolls: rolls, film: auto });
  }
  if (action === 'cure') {
    need(o.status === 'curing' && !!o.finished_at, 'Order tidak sedang curing');
    db.update('orders', o, { status: 'qc' });
    return done({ ok: true, next: 'qc' });
  }
  if (action === 'qc') {
    need(o.status === 'qc', 'Order tidak sedang menunggu QC');
    if (b.pass === true) {
      if (!(Array.isArray(b.checks) && b.checks.length === QC_CHECK_COUNT[o.service] && b.checks.every(function (x) { return x === true; }))) throw err_(400, 'Centang semua butir, atau catat reject');
      db.update('orders', o, { status: 'packing', rework_m: null, qc_by: u.code });
    } else {
      var reject = num_(b, 'reject_m'), max = o.rework_m == null ? o.meter : o.rework_m;
      if (reject > max) throw err_(400, 'Meter reject tidak boleh melebihi ' + max);
      reclassify_(ctx, o.order_no, 'Reject', reject, 'Tidak lolos QC');
      db.insert('logs', { order_no: o.order_no, type: 'Reject', reason: 'Tidak lolos QC, ' + reject + ' m dicetak ulang', value: null, counted: 0, by_user: u.code, at: now });
      db.update('orders', o, { status: 'antrian', approved_at: now, stage: o.service === 'dtf' ? 'dtf' : 'subp', rework_m: reject, qc_by: u.code });
    }
    return done();
  }
  if (action === 'pack') {
    need(o.status === 'packing', 'Order belum lolos QC');
    db.update('orders', o, { status: 'siap' });
    return done();
  }
  var receiver = str_(b, 'receiver', 120);
  need(o.status === 'siap', 'Order belum siap kirim');
  // Nomor Goods Issue berurutan per hari: GI-YYMMDD-001.
  var giPrefix = 'GI-' + localDay_(now, calendar_(settings_(db))).slice(2).replace(/-/g, '') + '-';
  var giTaken = db.filter('orders', function (x) { return x.gi_no && x.gi_no.indexOf(giPrefix) === 0; }).length;
  var giNo = giPrefix + ('00' + (giTaken + 1)).slice(-3);
  db.update('orders', o, { status: 'selesai', receiver: receiver, handed_at: now, gi_no: giNo });
  return done({ ok: true, gi_no: giNo });
}

// ---------- Inventory per roll / kemasan (sama dengan src/routes/inventory.ts) ----------
var RECEIVERS_ = ['gudang', 'op', 'cs', 'spv', 'manager'], STOCK_USERS_ = ['gudang', 'op', 'spv'], KEEPERS_ = ['gudang', 'spv'];
var USAGE_ = [['produksi', 'Produksi'], ['test', 'Test print'], ['reject', 'Reject'], ['refund', 'Refund'], ['waste', 'Waste']];
var CODE_RE = /^[A-Z0-9][A-Z0-9._-]{1,29}$/;
function round3_(n) { return Math.round(n * 1000) / 1000; }
function code_(b, k, label) {
  var v = str_(b, k, 30).toUpperCase();
  if (!CODE_RE.test(v)) throw err_(400, label + ' 2 sampai 30 huruf, angka, titik, garis, tanpa spasi');
  return v;
}
function amount_(v, label) {
  if (typeof v !== 'number' || !isFinite(v) || v < 0 || v > 1e6 || Math.abs(round3_(v) - v) > 1e-9) throw err_(400, label + ' harus angka 0 atau lebih, maksimal 3 angka desimal');
  return v;
}
/** Isi standar per kemasan (Master SKU): kosong = tidak diatur. */
// Pakai per meter PET film (tinta / powder). undefined = tidak diubah, null = tidak dipotong otomatis.
function perM_(b) {
  if (b.per_m === undefined) return undefined;
  if (b.per_m === null || b.per_m === '') return null;
  if (typeof b.per_m !== 'number' || !isFinite(b.per_m) || b.per_m <= 0 || b.per_m > 10000 || Math.abs(round3_(b.per_m) - b.per_m) > 1e-9) throw err_(400, 'Pakai per meter diisi angka lebih dari 0, maksimal 3 angka desimal');
  return b.per_m;
}
function pack_(b) {
  if (b.pack === undefined) return undefined;
  if (b.pack === null || b.pack === '' || b.pack === 0) return null;
  return amount_(b.pack, 'Isi per kemasan');
}
/** No GR otomatis: GRRM + tanggal lokal (YYMMDD) + urutan hari itu, mis. GRRM261210-01. */
function grPrefix_(day) { return 'GRRM' + day.slice(2, 4) + day.slice(5, 7) + day.slice(8, 10) + '-'; }
function nextGrNo_(db, day) {
  var pre = grPrefix_(day), n = 0;
  db.all('lots').forEach(function (l) { var b = String(l.batch || ''); if (b.indexOf(pre) === 0) n = Math.max(n, Number(b.slice(pre.length)) || 0); });
  n++;
  return pre + (n < 10 ? '0' + n : n);
}
var GR_FIXERS_ = ['gudang', 'spv', 'manager'];
function recount_(db, sku) {
  var k = db.find('skus', function (x) { return x.code === sku; });
  if (!k) return;
  db.update('skus', k, { stock: round3_(db.filter('lots', function (l) { return l.sku_code === sku && l.status === 'tersedia'; }).reduce(function (a, l) { return a + l.qty_left; }, 0)) });
}
function inventory_(ctx, action, b) {
  var db = ctx.db, u = ctx.user, now = Date.now(), ok = { status: 200, data: { ok: true } };
  function lotOf(code) { var l = db.find('lots', function (x) { return x.lot_code === code; }); if (!l) throw err_(404, 'Roll / lot tidak ditemukan'); return l; }
  function entry(sku, lot, type, qty, ref, note, key) { db.insert('stock_ledger', { sku_code: sku, lot_code: lot, type: type, qty: qty, ref: ref, note: note, by_user: u.code, at: Date.now(), request_key: key || null }); }
  if (action === 'sku') {
    allow_(ctx, KEEPERS_, 'stok');
    var code = code_(b, 'code', 'Kode SKU'), machine = one_(b, 'machine', ['dtf', 'subp', 'cal']), unit = one_(b, 'unit', ['meter', 'cm', 'ml', 'gram', 'pcs']), min = num_(b, 'min', true), name = str_(b, 'name', 150), kind = b.kind == null ? 'rm' : one_(b, 'kind', ['rm', 'fg', 'svc']);
    if (db.find('skus', function (x) { return x.code === code; })) throw err_(409, 'Kode SKU sudah dipakai');
    var ro2 = reorder_(b), pk = pack_(b);
    db.insert('skus', { code: code, name: name, svc: machine === 'dtf' ? 'dtf' : 'sub', unit: unit, stock: 0, min_stock: min, use_per_m: null, machine: machine, kind: kind, reorder_pcs: ro2 == null ? null : ro2, pack_qty: pk == null ? null : pk });
    audit_(ctx, 'sku_created', 'sku', code);
    return { status: 201, data: { ok: true } };
  }
  if (action === 'bin') {
    allow_(ctx, KEEPERS_, 'stok');
    var bc = code_(b, 'code', 'Kode bin'), have = db.find('bins', function (x) { return x.code === bc; });
    if (b.remove === true) {
      if (db.find('lots', function (l) { return l.bin === bc && l.status !== 'habis'; })) throw err_(409, 'Bin masih berisi barang');
      if (!have) throw err_(404, 'Bin tidak ditemukan');
      db.remove('bins', function (x) { return x.code === bc; });
    } else {
      if (have) throw err_(409, 'Kode bin sudah ada');
      db.insert('bins', { code: bc, note: opt_(b, 'note', 100), created_at: now });
    }
    audit_(ctx, b.remove === true ? 'bin_removed' : 'bin_created', 'bin', bc);
    return { status: 201, data: { ok: true } };
  }
  if (action === 'gr') {
    allow_(ctx, RECEIVERS_, 'stok');
    var key = str_(b, 'request_key', 64), sku = str_(b, 'sku', 60), auto = b.batch == null || b.batch === '', batch = auto ? null : code_(b, 'batch', 'No GR'), rolls = num_(b, 'rolls');
    if (rolls % 1 !== 0 || rolls > 100) throw err_(400, 'Jumlah roll / kemasan 1 sampai 100');
    var qty = amount_(b.qty, 'Isi per roll');
    if (!qty) throw err_(400, 'Isi per roll harus lebih dari 0');
    var supplier = str_(b, 'supplier', 150), docNo = opt_(b, 'doc_no', 150);
    var dup = db.filter('lots', function (l) { return l.request_key === key; });
    if (dup.length) return { status: 201, data: { ok: true, duplicate: true, batch: dup[0].batch, lots: dup.map(function (l) { return l.lot_code; }) } };
    if (!db.find('skus', function (x) { return x.code === sku; })) throw err_(404, 'SKU tidak ditemukan');
    if (auto) batch = nextGrNo_(db, localDay_(now, calendar_(settings_(db))));
    var n = db.filter('lots', function (l) { return l.batch === batch; }).reduce(function (a, l) { return Math.max(a, Number(l.lot_code.slice(batch.length + 1)) || 0); }, 0);
    var codes = [];
    for (var i = 0; i < rolls; i++) {
      var lc = batch + '-' + (++n < 10 ? '0' + n : n);
      db.insert('lots', { lot_code: lc, sku_code: sku, batch: batch, qty_initial: qty, qty_left: qty, status: 'menunggu', supplier: supplier, doc_no: docNo, received_by: u.code, received_at: now, request_key: key });
      entry(sku, lc, 'GR', qty, batch, supplier + (docNo ? ' · ' + docNo : ''));
      codes.push(lc);
    }
    audit_(ctx, 'goods_received', 'sku', sku, { batch: batch, rolls: rolls, qty: qty });
    return { status: 201, data: { ok: true, batch: batch, lots: codes } };
  }
  if (action === 'fix') {
    // Koreksi isi GR yang salah input (mis. 2000 ml seharusnya 1000 ml). Isi awal dan sisa bergeser sebesar selisihnya.
    allow_(ctx, RECEIVERS_, 'stok');
    var fl = b.lots, right = amount_(b.qty, 'Isi yang benar'), fwhy = str_(b, 'note', 300);
    if (!right) throw err_(400, 'Isi yang benar harus lebih dari 0');
    if (!Array.isArray(fl) || !fl.length || fl.length > 100) throw err_(400, 'Pilih 1 sampai 100 roll / kemasan');
    var keeper = GR_FIXERS_.indexOf(u.role) >= 0 || u.role === 'master', seenFix = {};
    var plan = fl.map(function (c) {
      if (typeof c !== 'string' || seenFix[c]) throw err_(400, 'Daftar roll tidak valid');
      seenFix[c] = true;
      var l = lotOf(c);
      if (l.status === 'habis') throw err_(409, c + ' sudah habis, tidak bisa dikoreksi');
      if (!keeper && l.received_by !== u.code) throw err_(403, c + ' diterima oleh ' + l.received_by + '. Koreksi oleh Gudang, SPV, atau Manager');
      var d = round3_(right - l.qty_initial), left = round3_(l.qty_left + d);
      if (!d) throw err_(409, c + ' isinya sudah ' + right);
      if (left < 0) throw err_(409, c + ' sudah terpakai ' + round3_(l.qty_initial - l.qty_left) + ', lebih dari isi yang benar');
      return { l: l, d: d, left: left, from: l.qty_initial };
    });
    var touchedFix = {};
    plan.forEach(function (x) {
      entry(x.l.sku_code, x.l.lot_code, 'Koreksi GR', x.d, x.l.batch, 'Isi ' + x.from + ' ke ' + right + ': ' + fwhy);
      db.update('lots', x.l, { qty_initial: right, qty_left: x.left, status: x.left > 0 ? x.l.status : 'habis' });
      touchedFix[x.l.sku_code] = true;
      audit_(ctx, 'gr_corrected', 'lot', x.l.lot_code, { from: x.from, to: right, delta: x.d });
    });
    Object.keys(touchedFix).forEach(function (k) { recount_(db, k); });
    return { status: 200, data: { ok: true, fixed: plan.length } };
  }
  if (action === 'putaway') {
    allow_(ctx, RECEIVERS_, 'stok');
    // Satu roll ("lot") atau banyak roll sekaligus ("lots", put away massal) dalam satu permintaan.
    var bin = str_(b, 'bin', 30).toUpperCase(), many = Array.isArray(b.lots);
    if (many && (!b.lots.length || b.lots.length > 200)) throw err_(400, 'Pilih 1 sampai 200 roll');
    var codesIn = many ? b.lots.map(function (x) { return str_({ lot: x }, 'lot', 40); }) : [str_(b, 'lot', 40)];
    if (codesIn.some(function (c, i) { return codesIn.indexOf(c) !== i; })) throw err_(400, 'Ada roll yang dipilih dua kali');
    if (!db.find('bins', function (x) { return x.code === bin; })) throw err_(400, 'Bin belum terdaftar di Master Bin');
    // Periksa semua roll dulu agar tidak ada yang tersimpan setengah.
    var picked = codesIn.map(function (pc) {
      var lot = lotOf(pc);
      if (lot.status === 'habis') throw err_(409, (many ? pc + ': ' : '') + 'Roll ini sudah habis');
      if (lot.bin === bin) throw err_(409, (many ? pc + ': ' : '') + 'Roll sudah berada di bin tersebut');
      return lot;
    });
    var touched = {};
    picked.forEach(function (lot) {
      var from = lot.bin;
      db.update('lots', lot, { bin: bin, status: 'tersedia', putaway_by: u.code, putaway_at: now });
      entry(lot.sku_code, lot.lot_code, from ? 'Pindah bin' : 'Put away', 0, bin, from ? from + ' ke ' + bin : null);
      touched[lot.sku_code] = 1;
    });
    Object.keys(touched).forEach(function (sku) { recount_(db, sku); });
    return many ? { status: 200, data: { ok: true, count: picked.length } } : ok;
  }
  if (action === 'use') {
    allow_(ctx, STOCK_USERS_, 'stok');
    var rk = str_(b, 'request_key', 64), uc = str_(b, 'lot', 40);
    var parsed = partsOf_(b);
    var orderNo = opt_(b, 'order_no', 40);
    if (db.find('stock_ledger', function (l) { return l.request_key === rk; })) return { status: 201, data: { ok: true, duplicate: true } };
    var ul = lotOf(uc);
    if (ul.status !== 'tersedia') throw err_(409, ul.status === 'menunggu' ? 'Roll belum di-put away' : 'Roll ini sudah habis');
    if (orderNo && !db.find('orders', function (o) { return o.order_no === orderNo; })) throw err_(400, 'Nomor order tidak ditemukan');
    return { status: 201, data: { ok: true, left: consume_(ctx, ul, parsed.parts, orderNo || 'manual', parsed.note, rk) } };
  }
  if (action === 'reclass') {
    allow_(ctx, STOCK_USERS_, 'stok');
    var no = str_(b, 'order_no', 40), type = one_(b, 'type', ['Reject', 'Refund']), meter = amount_(b.meter, 'Meter'), reason = str_(b, 'reason', 300);
    if (!meter) throw err_(400, 'Isi meter lebih dari 0');
    var can = reclassPlan_(db, no, meter).moved;
    if (can < meter - 1e-9) throw err_(409, 'Pemakaian produksi order ini hanya ' + can + ' m');
    reclassify_(ctx, no, type, meter, reason);
    audit_(ctx, 'stock_reclass', 'order', no, { type: type, meter: meter });
    return { status: 201, data: { ok: true, moved: meter } };
  }
  if (action === 'empty') {
    allow_(ctx, STOCK_USERS_, 'stok');
    var ec = str_(b, 'lot', 40), el = lotOf(ec);
    if (el.status !== 'tersedia') throw err_(409, 'Hanya roll yang tersedia yang dapat ditandai habis');
    entry(el.sku_code, ec, 'Habis', -el.qty_left, 'manual', opt_(b, 'note', 300));
    db.update('lots', el, { qty_left: 0, status: 'habis' });
    recount_(db, el.sku_code);
    return ok;
  }
  allow_(ctx, ['spv'], 'stok');
  var ac = str_(b, 'lot', 40), actual = amount_(b.qty, 'Sisa aktual'), why = str_(b, 'note', 300), al = lotOf(ac);
  if (al.status === 'menunggu') throw err_(409, 'Roll belum di-put away');
  var delta = round3_(actual - al.qty_left);
  if (!delta) throw err_(409, 'Sisa aktual sama dengan catatan');
  entry(al.sku_code, ac, 'Opname', delta, 'opname', why);
  db.update('lots', al, { qty_left: actual, status: actual > 0 ? 'tersedia' : 'habis' });
  recount_(db, al.sku_code);
  audit_(ctx, 'stock_adjusted', 'lot', ac, { delta: delta });
  return ok;
}

// ---------- Adjustment stok (sama dengan src/routes/inventory.ts /adjustment) ----------
// Mengaktualkan stok setelah stock opname / cycle count: SKU, jumlah (+ / -), alasan. Tercatat di Kartu stok sebagai "Adjustment"
// dengan nomor ADJ-YYMMDD-NN dan otomatis masuk Report. Minus: dari roll / kemasan terpilih, atau otomatis dari yang tertua (yang terpasang di mesin terakhir).
// Plus: ke roll / kemasan terpilih, atau sebagai kemasan baru di bin terpilih.
var ADJUSTERS_ = ['gudang', 'spv', 'manager', 'fat'];
var ADJ_REASONS_ = ['Hasil cycle count', 'Hasil stock opname', 'Barang rusak', 'Barang hilang', 'Barang ditemukan', 'Salah input', 'Lainnya'];
function adjQty_(v) {
  if (typeof v !== 'number' || !isFinite(v) || v === 0 || Math.abs(v) > 1e6 || Math.abs(round3_(v) - v) > 1e-9) throw err_(400, 'Jumlah adjustment diisi angka selain 0 (minus untuk mengurangi), maksimal 3 angka desimal');
  return v;
}
function adjustment_(ctx, b) {
  var db = ctx.db, u = ctx.user;
  allow_(ctx, ADJUSTERS_);
  if (u.role !== 'master') { var pg = pages_(db, u.role); if (pg.indexOf('stok') < 0 && pg.indexOf('cycle') < 0) throw err_(403, 'Menu ini tidak diizinkan untuk peran Anda'); }
  var key = str_(b, 'request_key', 64);
  var dup = db.filter('stock_ledger', function (l) { return l.request_key === key && l.type === 'Adjustment'; });
  if (dup.length) return { status: 201, data: { ok: true, duplicate: true, no: dup[0].ref } };
  var code = str_(b, 'sku', 60), qty = adjQty_(b.qty), reason = one_(b, 'reason', ADJ_REASONS_), note = str_(b, 'note', 300);
  var lotCode = b.lot == null || b.lot === '' ? null : str_(b, 'lot', 40);
  var sku = db.find('skus', function (x) { return x.code === code; });
  if (!sku) throw err_(404, 'SKU tidak ditemukan');
  if (!isMaterial_(sku)) throw err_(400, 'Adjustment hanya untuk bahan baku (barang jadi dan jasa tidak punya stok roll)');
  var now = Date.now(), day = localDay_(now, calendar_(settings_(db))), pre = 'ADJ-' + day.slice(2, 4) + day.slice(5, 7) + day.slice(8, 10) + '-', n = 0;
  db.filter('stock_ledger', function (l) { return l.type === 'Adjustment' && String(l.ref || '').indexOf(pre) === 0; }).forEach(function (l) { n = Math.max(n, Number(String(l.ref).slice(pre.length)) || 0); });
  var no = pre + (++n < 10 ? '0' + n : n), text = reason + ': ' + note, done = [];
  function entry(lot, d) { db.insert('stock_ledger', { sku_code: code, lot_code: lot, type: 'Adjustment', qty: d, ref: no, note: text, by_user: u.code, at: now, request_key: key }); done.push({ lot: lot, qty: d }); }
  function lotOf(c) {
    var l = db.find('lots', function (x) { return x.lot_code === c; });
    if (!l) throw err_(404, 'Roll / kemasan tidak ditemukan');
    if (l.sku_code !== code) throw err_(400, c + ' bukan milik SKU ' + code);
    if (l.status === 'habis' && qty < 0) throw err_(409, c + ' sudah habis');
    return l;
  }
  if (qty < 0) {
    var need = -qty, list;
    if (lotCode) list = [lotOf(lotCode)];
    else {
      var onMachine = {};
      db.filter('supply_loads', function (x) { return x.unloaded_at == null; }).forEach(function (x) { onMachine[x.lot_code] = true; });
      db.filter('film_loads', function (x) { return x.unloaded_at == null; }).forEach(function (x) { onMachine[x.lot_code] = true; });
      list = db.filter('lots', function (l) { return l.sku_code === code && l.status === 'tersedia' && (l.qty_left || 0) > 0; }).slice()
        .sort(function (a, c) { return (onMachine[a.lot_code] ? 1 : 0) - (onMachine[c.lot_code] ? 1 : 0) || a.received_at - c.received_at || (a.lot_code < c.lot_code ? -1 : 1); });
    }
    var have = round3_(list.reduce(function (a, l) { return a + (l.qty_left || 0); }, 0));
    if (have < need - 1e-9) throw err_(409, 'Stok ' + (lotCode ? lotCode : sku.name) + ' hanya ' + have + ' ' + sku.unit + ', tidak bisa dikurangi ' + need + ' ' + sku.unit);
    list.forEach(function (l) {
      if (need <= 1e-9) return;
      var take = round3_(Math.min(need, l.qty_left || 0)), left = round3_((l.qty_left || 0) - take);
      if (take <= 0) return;
      entry(l.lot_code, -take);
      db.update('lots', l, { qty_left: left, status: left > 0 ? l.status : (l.status === 'menunggu' ? 'menunggu' : 'habis') });
      need = round3_(need - take);
    });
  } else if (lotCode) {
    var pl = lotOf(lotCode), back = pl.status === 'habis';
    if (back && !pl.bin) throw err_(409, lotCode + ' tidak punya bin. Tambahkan sebagai kemasan baru');
    entry(pl.lot_code, qty);
    db.update('lots', pl, { qty_left: round3_((pl.qty_left || 0) + qty), status: back ? 'tersedia' : pl.status });
  } else {
    var bin = str_(b, 'bin', 30).toUpperCase();
    if (!db.find('bins', function (x) { return x.code === bin; })) throw err_(400, 'Bin belum terdaftar di Master Bin');
    var lc = no + '-01';
    db.insert('lots', { lot_code: lc, sku_code: code, batch: no, qty_initial: qty, qty_left: qty, bin: bin, status: 'tersedia', supplier: 'Adjustment', doc_no: reason, received_by: u.code, received_at: now, putaway_by: u.code, putaway_at: now, request_key: key });
    entry(lc, qty);
  }
  recount_(db, code);
  audit_(ctx, 'stock_adjustment', 'sku', code, { no: no, qty: qty, reason: reason, lots: done.map(function (x) { return x.lot; }) });
  return { status: 201, data: { ok: true, no: no, lots: done } };
}

// ---------- Cycle Count bahan baku (sama dengan src/routes/cycle.ts dan src/lib/cycle.ts) ----------
var CC_COUNTERS_ = ['gudang', 'op', 'spv', 'fat', 'manager'], CC_APPROVERS_ = ['fat', 'spv', 'manager'];
var CC_TOLERANCE_PCT = 2;
// Baseline awal PET film: selongsong 1 kg, 1 kg per 10 m.
var CC_SEED = { sku_code: 'SDP-DTF-FLM-60', method: 'timbang', tare_g: 1000, ref_qty: 10, ref_g: 1000, note: 'Baseline awal: selongsong 1 kg, 1 kg per 10 m', updated_by: 'sistem' };
/** Sisa dari berat kotor: (berat - wadah) / berat acuan x isi acuan. null bila di bawah berat wadah. */
function cycleQty_(b, grossG) {
  if (!b.ref_g || !b.ref_qty) return null;
  var net = grossG - (b.tare_g || 0);
  if (net < -1e-9) return null;
  return Math.max(0, round3_((net / b.ref_g) * b.ref_qty));
}
function cycleNeedsNote_(system, counted) {
  var diff = Math.abs(counted - system);
  if (diff < 1e-9) return false;
  if (system <= 0) return true;
  return (diff / system) * 100 > CC_TOLERANCE_PCT + 1e-9;
}
function grams_(v, label, allowNull) {
  if ((v === undefined || v === null || v === '') && allowNull) return null;
  if (typeof v !== 'number' || !isFinite(v) || v < 0 || v > 1e7 || Math.abs(round3_(v) - v) > 1e-9) throw err_(400, label + ' harus angka 0 atau lebih, maksimal 3 angka desimal');
  return v;
}
function cycleState_(db, role) {
  var approver = role === 'master' || CC_APPROVERS_.indexOf(role) >= 0;
  var all = db.all('cycle_counts'), closed = all.filter(function (s) { return s.status !== 'hitung'; }).slice(-20);
  var list = all.filter(function (s) { return s.status === 'hitung' || closed.indexOf(s) >= 0; }).sort(function (a, b) { return b.id - a.id; });
  var lines = db.all('cycle_lines');
  return {
    approver: approver,
    counts: list.map(function (s) {
      return {
        no: s.cc_no, scope: s.scope, status: s.status, note: s.note, by: s.created_by, at: s.created_at, closedBy: s.closed_by, closedAt: s.closed_at,
        lines: lines.filter(function (l) { return l.cc_no === s.cc_no; }).sort(function (a, b) { return a.id - b.id; }).map(function (l) {
          var show = approver || l.counted_at != null || s.status !== 'hitung';
          return { lot: l.lot_code, sku: l.sku_code, bin: l.bin, system: show ? l.system_qty : null, gross: l.gross_g, counted: l.counted_qty, variance: show ? l.variance : null, note: l.note, by: l.counted_by, at: l.counted_at };
        })
      };
    }),
    baselines: db.all('cc_baselines').map(function (x) { return { sku: x.sku_code, method: x.method, tare: x.tare_g, refQty: x.ref_qty, refG: x.ref_g, note: x.note, by: x.updated_by, at: x.updated_at }; }).sort(function (a, b) { return a.sku < b.sku ? -1 : 1; })
  };
}
function cycle_(ctx, action, b) {
  var db = ctx.db, u = ctx.user;
  function sessionOf(no) {
    var s = db.find('cycle_counts', function (x) { return x.cc_no === no; });
    if (!s) throw err_(404, 'Sesi cycle count tidak ditemukan');
    if (s.status !== 'hitung') throw err_(409, 'Sesi ini sudah ' + (s.status === 'batal' ? 'dibatalkan' : 'diposting'));
    return s;
  }
  if (action === 'baseline') {
    allow_(ctx, CC_APPROVERS_, 'cycle');
    var sku = str_(b, 'sku', 60), method = one_(b, 'method', ['timbang', 'hitung']);
    var tare = grams_(b.tare_g, 'Berat wadah', method === 'hitung'), refQty = grams_(b.ref_qty, 'Isi acuan', method === 'hitung'), refG = grams_(b.ref_g, 'Berat isi acuan', method === 'hitung');
    if (method === 'timbang' && (!refQty || !refG)) throw err_(400, 'Isi acuan dan beratnya harus lebih dari 0');
    var bnote = opt_(b, 'note', 300);
    if (!db.find('skus', function (x) { return x.code === sku; })) throw err_(404, 'SKU tidak ditemukan');
    var row = { sku_code: sku, method: method, tare_g: tare, ref_qty: refQty, ref_g: refG, note: bnote, updated_by: u.code, updated_at: Date.now() };
    var have = db.find('cc_baselines', function (x) { return x.sku_code === sku; });
    if (have) db.update('cc_baselines', have, row); else db.insert('cc_baselines', row);
    audit_(ctx, 'cc_baseline', 'sku', sku, { method: method, tare: tare, refQty: refQty, refG: refG });
    return { status: 200, data: { ok: true } };
  }
  if (action === 'start') {
    allow_(ctx, CC_COUNTERS_, 'cycle');
    var skus = b.skus === undefined || b.skus === null ? [] : b.skus;
    if (!Array.isArray(skus) || skus.length > 50 || skus.some(function (x) { return typeof x !== 'string'; })) throw err_(400, 'Daftar SKU tidak valid');
    var bin = opt_(b, 'bin', 30);
    bin = bin ? bin.toUpperCase() : null;
    var snote = opt_(b, 'note', 300);
    var openNos = {};
    db.all('cycle_counts').forEach(function (s) { if (s.status === 'hitung') openNos[s.cc_no] = true; });
    var busy = {};
    db.all('cycle_lines').forEach(function (l) { if (openNos[l.cc_no]) busy[l.lot_code] = true; });
    var lots = db.filter('lots', function (l) { return l.status === 'tersedia' && (!skus.length || skus.indexOf(l.sku_code) >= 0) && (!bin || l.bin === bin) && !busy[l.lot_code]; })
      .sort(function (a, c) { return String(a.bin) < String(c.bin) ? -1 : String(a.bin) > String(c.bin) ? 1 : a.sku_code < c.sku_code ? -1 : a.sku_code > c.sku_code ? 1 : a.lot_code < c.lot_code ? -1 : 1; });
    if (!lots.length) throw err_(409, 'Tidak ada roll / kemasan di rak untuk dihitung (atau semuanya sedang dihitung di sesi lain)');
    var day = localDay_(Date.now(), calendar_(settings_(db))).replace(/-/g, '').slice(2);
    var n = db.filter('cycle_counts', function (s) { return s.cc_no.indexOf('CC-' + day + '-') === 0; }).length + 1;
    var no = 'CC-' + day + '-' + (n < 10 ? '0' + n : n);
    var scope = [skus.length ? 'SKU ' + skus.join(', ') : 'Semua SKU', bin ? 'bin ' + bin : 'semua bin'].join(', ');
    db.insert('cycle_counts', { cc_no: no, scope: scope, status: 'hitung', note: snote, created_by: u.code, created_at: Date.now() });
    lots.forEach(function (l) { db.insert('cycle_lines', { cc_no: no, lot_code: l.lot_code, sku_code: l.sku_code, bin: l.bin }); });
    audit_(ctx, 'cc_started', 'cycle', no, { scope: scope, lots: lots.length });
    return { status: 201, data: { ok: true, no: no, lots: lots.length } };
  }
  if (action === 'count') {
    allow_(ctx, CC_COUNTERS_, 'cycle');
    var cno = str_(b, 'cc_no', 30), code = str_(b, 'lot', 40);
    var gross = grams_(b.gross_g, 'Berat timbang', true);
    var direct = gross === null ? grams_(b.qty, 'Jumlah hitung') : null;
    var cnote = opt_(b, 'note', 300);
    sessionOf(cno);
    var line = db.find('cycle_lines', function (l) { return l.cc_no === cno && l.lot_code === code; });
    if (!line) throw err_(404, 'Roll ini tidak termasuk sesi tersebut');
    var lot = db.find('lots', function (x) { return x.lot_code === code; });
    if (!lot) throw err_(404, 'Roll / lot tidak ditemukan');
    var counted = direct;
    if (gross !== null) {
      var base = db.find('cc_baselines', function (x) { return x.sku_code === line.sku_code; });
      if (!base || base.method !== 'timbang') throw err_(400, 'Baseline berat SKU ini belum diatur. Isi jumlah langsung atau atur baseline dahulu');
      var q = cycleQty_(base, gross);
      if (q === null) throw err_(400, 'Berat ' + gross + ' g di bawah berat wadah / selongsong (' + base.tare_g + ' g). Periksa timbangan atau baseline');
      counted = q;
    }
    var system = round3_(lot.qty_left || 0), variance = round3_(counted - system);
    if (cycleNeedsNote_(system, counted) && !cnote) throw err_(400, 'Selisih lebih dari toleransi. Isi keterangan');
    db.update('cycle_lines', line, { system_qty: system, gross_g: gross, counted_qty: counted, variance: variance, note: cnote, counted_by: u.code, counted_at: Date.now() });
    var res = { ok: true, counted: counted };
    if (u.role === 'master' || CC_APPROVERS_.indexOf(u.role) >= 0) { res.system = system; res.variance = variance; }
    return { status: 200, data: res };
  }
  if (action === 'post') {
    allow_(ctx, CC_APPROVERS_, 'cycle');
    var pno = str_(b, 'cc_no', 30), ps = sessionOf(pno);
    var plines = db.filter('cycle_lines', function (l) { return l.cc_no === pno; }).sort(function (a, c) { return a.id - c.id; });
    var left = plines.filter(function (l) { return l.counted_at == null; }).length;
    if (left) throw err_(409, left + ' roll belum dihitung');
    var touched = {}, adjusted = 0;
    plines.forEach(function (l) {
      if (!l.variance) return;
      var pl = db.find('lots', function (x) { return x.lot_code === l.lot_code; });
      if (!pl) return;
      var next = Math.max(0, round3_((pl.qty_left || 0) + l.variance)), delta = round3_(next - (pl.qty_left || 0));
      if (!delta) return;
      db.insert('stock_ledger', { sku_code: pl.sku_code, lot_code: pl.lot_code, type: 'Cycle Count', qty: delta, ref: pno, note: l.note || ('Hitung ' + l.counted_qty + ', sistem ' + l.system_qty), by_user: u.code, at: Date.now(), request_key: null });
      db.update('lots', pl, { qty_left: next, status: pl.bin ? (next > 0 ? 'tersedia' : 'habis') : pl.status });
      touched[pl.sku_code] = true;
      adjusted++;
    });
    Object.keys(touched).forEach(function (k) { recount_(db, k); });
    db.update('cycle_counts', ps, { status: 'diposting', closed_by: u.code, closed_at: Date.now() });
    audit_(ctx, 'cc_posted', 'cycle', pno, { lines: plines.length, adjusted: adjusted });
    return { status: 200, data: { ok: true, adjusted: adjusted } };
  }
  allow_(ctx, CC_COUNTERS_, 'cycle');
  var xno = str_(b, 'cc_no', 30), xs = sessionOf(xno);
  if (u.role !== 'master' && CC_APPROVERS_.indexOf(u.role) < 0 && xs.created_by !== u.code) throw err_(403, 'Hanya pembuat sesi atau FAT / SPV / Manager yang dapat membatalkan');
  db.update('cycle_counts', xs, { status: 'batal', closed_by: u.code, closed_at: Date.now() });
  audit_(ctx, 'cc_cancelled', 'cycle', xno);
  return { status: 200, data: { ok: true } };
}

// ---------- Kelola Data: khusus master (sama dengan src/routes/manage.ts). audit_log tidak pernah dihapus. ----------
var STATUSES = ['cek', 'revisi', 'bayar', 'antrian', 'produksi', 'curing', 'qc', 'packing', 'siap', 'selesai', 'ditolak'];
function manage_(ctx, method, path, b) {
  allow_(ctx, []);
  var db = ctx.db, m, ok = { status: 200, data: { ok: true } };
  function byId(table, id, label) { var r = db.find(table, function (x) { return x.id === id; }); if (!r) throw err_(404, label + ' tidak ditemukan'); return r; }
  if ((m = /^\/api\/manage\/orders\/(\d+)$/.exec(path))) {
    var o = byId('orders', Number(m[1]), 'Order');
    if (method === 'DELETE') {
      var used = {};
      db.filter('stock_ledger', function (l) { return l.ref === o.order_no && l.lot_code; }).forEach(function (l) { used[l.lot_code] = (used[l.lot_code] || 0) + l.qty; });
      Object.keys(used).forEach(function (code) {
        var lot = db.find('lots', function (x) { return x.lot_code === code; });
        if (!lot) return;
        var left = round3_(lot.qty_left - used[code]);
        db.update('lots', lot, { qty_left: left, status: left > 0 ? 'tersedia' : 'habis' });
        recount_(db, lot.sku_code);
      });
      var oid = o.id, no = o.order_no, total = o.total;
      db.remove('stock_ledger', function (l) { return l.ref === no; });
      db.remove('payments', function (p) { return p.order_id === oid; });
      mokaUnlink_(db);
      db.remove('logs', function (l) { return l.order_no === no; });
      db.remove('orders', function (x) { return x.id === oid; });
      audit_(ctx, 'manage_order_delete', 'order', oid, { order_no: no, total: total });
      return ok;
    }
    if (method === 'PATCH') {
      var status = b.status === undefined ? o.status : one_(b, 'status', STATUSES);
      var stage = b.stage === undefined ? o.stage : one_(b, 'stage', ['dtf', 'subp', 'cal']);
      if ((stage === 'dtf') !== (o.service === 'dtf')) throw err_(400, 'Tahap mesin tidak sesuai layanan order');
      if (status === 'curing' && stage !== 'dtf') throw err_(400, 'Curing hanya untuk DTF');
      var running = ['produksi', 'curing'];
      if (running.indexOf(status) >= 0 && db.find('orders', function (x) { return x.stage === stage && x.id !== o.id && running.indexOf(x.status) >= 0 && !curingAfterPrint_(x); })) throw err_(409, 'Mesin masih mengerjakan order lain');
      var t = Date.now();
      db.update('orders', o, {
        customer_name: b.customer_name === undefined ? o.customer_name : str_(b, 'customer_name', 150),
        wa: b.wa === undefined ? o.wa : str_(b, 'wa', 40),
        file_ref: b.file_ref === undefined ? o.file_ref : str_(b, 'file_ref', 300),
        note: b.note === undefined ? o.note : opt_(b, 'note', 500),
        deadline: b.deadline === undefined ? o.deadline : deadline_(b),
        status: status, stage: stage,
        approved_at: o.approved_at || (['antrian', 'produksi', 'curing'].indexOf(status) >= 0 ? t : null),
        started_at: o.started_at || (running.indexOf(status) >= 0 ? t : null)
      });
      audit_(ctx, 'manage_order_edit', 'order', o.id, b);
      return ok;
    }
  }
  if (method === 'DELETE' && (m = /^\/api\/manage\/(payments|logs|qc)\/(\d+)$/.exec(path))) {
    var table = m[1] === 'qc' ? 'qc_reports' : m[1], rid = Number(m[2]);
    var row = byId(table, rid, m[1] === 'payments' ? 'Pembayaran' : m[1] === 'qc' ? 'Laporan QC' : 'Catatan');
    audit_(ctx, 'manage_' + m[1] + '_delete', table, rid, row);
    db.remove(table, function (x) { return x.id === rid; });
    if (table === 'payments') mokaUnlink_(db);
    return ok;
  }
  if ((m = /^\/api\/manage\/customers\/(\d+)$/.exec(path))) {
    var c = byId('customers', Number(m[1]), 'Pelanggan'), cid = c.id;
    if (method === 'DELETE') {
      if (db.find('orders', function (x) { return x.customer_id === cid; })) throw err_(409, 'Pelanggan masih punya order. Hapus ordernya dahulu.');
      db.remove('customers', function (x) { return x.id === cid; });
      audit_(ctx, 'manage_customer_delete', 'customer', cid);
      return ok;
    }
    if (method === 'PATCH') {
      db.update('customers', c, {
        name: b.name === undefined ? c.name : str_(b, 'name', 150),
        wa: b.wa === undefined ? c.wa : str_(b, 'wa', 40),
        status: b.status === undefined ? c.status : one_(b, 'status', ['aktif', 'menunggu', 'ditolak'])
      });
      audit_(ctx, 'manage_customer_edit', 'customer', cid, b);
      return ok;
    }
  }
  if (method === 'DELETE' && (m = /^\/api\/manage\/lots\/([A-Za-z0-9._-]+)$/.exec(path))) {
    var code2 = m[1], lot = db.find('lots', function (x) { return x.lot_code === code2; });
    if (!lot) throw err_(404, 'Roll tidak ditemukan');
    var skuOf = lot.sku_code;
    db.remove('stock_ledger', function (l) { return l.lot_code === code2; });
    db.remove('cycle_lines', function (l) { return l.lot_code === code2; });
    db.remove('film_loads', function (l) { return l.lot_code === code2; });
    db.remove('supply_loads', function (l) { return l.lot_code === code2; });
    db.remove('lots', function (x) { return x.lot_code === code2; });
    recount_(db, skuOf);
    audit_(ctx, 'manage_lot_delete', 'lot', code2);
    return ok;
  }
  if (method === 'DELETE' && (m = /^\/api\/manage\/users\/(\d+)$/.exec(path))) {
    var uid = Number(m[1]);
    if (uid === ctx.user.id) throw err_(403, 'Akun yang sedang dipakai tidak dapat dihapus');
    var target = byId('users', uid, 'Pengguna'), code = target.code;
    if (db.find('files', function (f) { return f.uploaded_by === uid; })) throw err_(409, 'Pengguna ini punya berkas unggahan. Nonaktifkan saja, atau bersihkan data simulasi dahulu.');
    db.remove('sessions', function (x) { return x.user_id === uid; });
    db.remove('users', function (x) { return x.id === uid; });
    audit_(ctx, 'manage_user_delete', 'user', uid, { code: code });
    return ok;
  }
  if (method === 'POST' && path === '/api/manage/reset') {
    if (b.confirm !== 'HAPUS SEMUA') throw err_(400, 'Ketik HAPUS SEMUA untuk melanjutkan');
    // Berkas di Drive tidak dihapus; hanya catatannya di spreadsheet.
    ['payments', 'logs', 'stock_ledger', 'cycle_lines', 'cycle_counts', 'film_loads', 'supply_loads', 'maintenance', 'bookings', 'lots', 'qc_reports', 'shift_reports', 'orders', 'files'].concat(b.customers === true ? ['customers'] : []).forEach(function (t2) { db.remove(t2, function () { return true; }); });
    mokaUnlink_(db);
    db.all('skus').forEach(function (k) { db.update('skus', k, { stock: 0 }); });
    audit_(ctx, 'manage_reset', 'all', null, { customers: b.customers === true });
    return ok;
  }
  throw err_(404, 'Endpoint tidak ditemukan');
}

// ---------- Potret data untuk layar ----------
function state_(ctx) {
  var db = ctx.db, u = ctx.user, master = u.role === 'master';
  // Menu Booking hanya untuk akun customer.
  var pages = master ? GRANTABLE.filter(function (p) { return p !== 'booking'; }).concat(['atur', 'pengguna', 'akses', 'data', 'akun']) : pages_(db, u.role).filter(function (p) { return p !== 'booking' || u.role === 'customer'; }).concat(['akun']);
  function has() { return Array.prototype.slice.call(arguments).some(function (p) { return pages.indexOf(p) >= 0; }); }
  var raw = settings_(db), cal = calendar_(raw);
  var out = { api: 33, features: ['putawayMany', 'report', 'kpi', 'adjustment', 'maintenance', 'booking'], kpi: kpiConfig_(raw.kpi), shift2Start: raw.shift2_start || SHIFT2_DEFAULT, workBlocks: raw.work_blocks || WORK_BLOCKS_DEFAULT, me: { code: u.code, name: u.name, role: u.role, store: u.store }, pages: pages, today: localDay_(Date.now(), cal), calendar: cal, settings: numeric_(raw), orders: [], customers: [], skus: [], ledger: [], loss: [], qcReports: [], users: [], access: {} };
  if (ORDER_PAGES.some(function (p) { return pages.indexOf(p) >= 0; })) {
    var custCode = {};
    db.all('customers').forEach(function (c) { custCode[c.id] = c.code; });
    var all = db.filter('orders', function (o) { return u.role !== 'store' || o.created_by === u.code; });
    var closed = all.filter(function (o) { return o.status === 'selesai' || o.status === 'ditolak'; }).slice(-300);
    var list = all.filter(function (o) { return o.status !== 'selesai' && o.status !== 'ditolak'; }).concat(closed).sort(function (a, b) { return a.id - b.id; });
    var pays = {};
    db.all('payments').forEach(function (p) { (pays[p.order_id] = pays[p.order_id] || []).push({ id: p.id, amount: p.amount, method: p.method, by: p.by_user, at: p.at, moka: p.moka_ref || null }); });
    var contact = master || ['cs', 'crm', 'store', 'spv', 'manager', 'fat'].indexOf(u.role) >= 0;
    out.orders = list.map(function (o) {
      return {
        dbId: o.id, id: o.order_no, track: o.track_code, type: o.type, service: o.service, custCode: custCode[o.customer_id] || null, customer: o.customer_name, wa: contact ? o.wa : '', source: o.source, store: o.store || '-',
        items: JSON.parse(o.items), total: o.total, meter: o.meter, file: o.file_ref, fileKey: o.file_key, deadline: o.deadline, note: o.note, status: o.status, stage: o.stage, priority: !!o.priority, issue: o.issue, reworkM: o.rework_m, process: o.process,
        receiver: o.receiver, fabric: o.fabric_sku, slotAt: o.slot_at == null ? null : o.slot_at, giNo: o.gi_no || null, files: o.files || null, mokaRef: o.moka_ref || null, filmM: o.film_m || o.meter, handed: o.handed_at == null ? null : o.handed_at, createdBy: o.created_by, created: o.created_at, approved: o.approved_at, started: o.started_at, finished: o.finished_at == null ? null : o.finished_at, pay: pays[o.id] || []
      };
    });
  }
  if (has('input', 'pelanggan')) out.customerCount = db.all('customers').length;
  var onRack = {};
  var packs = {};
  if (has('stok', 'dashboard', 'cycle')) db.all('lots').forEach(function (l) { if (l.status === 'tersedia') onRack[l.sku_code] = (onRack[l.sku_code] || 0) + l.qty_left; if (l.status !== 'habis') packs[l.sku_code] = (packs[l.sku_code] || 0) + 1; });
  if (has('stok', 'dashboard', 'cycle')) out.skus = db.all('skus').map(function (k) { return { code: k.code, name: k.name, svc: k.svc, unit: k.unit, stock: round3_(onRack[k.code] || 0), min: k.min_stock || 0, machine: k.machine, kind: k.kind || 'rm', reorder: k.reorder_pcs == null ? null : k.reorder_pcs, packs: packs[k.code] || 0, pack: k.pack_qty == null ? null : k.pack_qty, perM: k.use_per_m == null ? null : k.use_per_m }; }).sort(function (a, b) { return a.code < b.code ? -1 : 1; });
  if (has('stok')) out.sold = soldOf_(db.all('orders'), db.all('skus'), out.today, function (ms) { return localDay_(ms, cal); });
  if (has('stok', 'cycle')) {
    var lots = db.all('lots'), emptied = lots.filter(function (l) { return l.status === 'habis'; }).slice(-100);
    out.lots = lots.filter(function (l) { return l.status !== 'habis' || emptied.indexOf(l) >= 0; }).map(function (l) {
      return { lot: l.lot_code, sku: l.sku_code, batch: l.batch, initial: l.qty_initial, left: l.qty_left || 0, bin: l.bin, status: l.status, supplier: l.supplier, doc: l.doc_no, by: l.received_by, at: l.received_at };
    });
    out.bins = db.all('bins').map(function (x) { return { code: x.code, note: x.note }; }).sort(function (a, b) { return a.code < b.code ? -1 : 1; });
    if (has('stok')) out.ledger = db.all('stock_ledger').slice(-200).reverse().map(function (l) { return { at: l.at, code: l.sku_code, lot: l.lot_code, type: l.type, qty: l.qty || 0, ref: l.ref, note: l.note, by: l.by_user }; });
    if (has('stok', 'cycle')) out.adjustments = db.filter('stock_ledger', function (l) { return l.type === 'Adjustment'; }).slice(-100).reverse().map(function (l) { return { at: l.at, no: l.ref, code: l.sku_code, lot: l.lot_code, qty: l.qty || 0, note: l.note, by: l.by_user }; });
  }
  if (has('cycle')) out.cycle = cycleState_(db, u.role);
  if (has('bayar')) out.moka = mokaState_(db);
  if (has('input', 'dashboard', 'produksi', 'papan')) {
    var cfg = planConfig_(raw, db), jobs = activeJobs_(db), t = Date.now();
    out.capacity = { days: days_(jobs, t, cfg), slots: plan_(jobs, t, cfg).slots, slaDue: slaDue_(t, cfg.cal), overtime: overtimeOf_(raw).filter(function (o) { return o.day >= out.today; }) };
    if (has('papan')) {
      out.capacity.board = board_(jobs, t, cfg);
      out.capacity.suggest = suggestShifts_(jobs, t, cfg);
      out.shifts = db.filter('logs', function (l) { return l.type === 'Geser Slot'; }).slice(-30).reverse().map(function (l) { return { id: l.id, id_order: l.order_no, reason: l.reason, by: l.by_user, at: l.at }; });
      // Booking customer: yang masih aktif dan 50 terakhir yang sudah selesai (jadi order, hangus, batal).
      var bks = db.all('bookings'), closedBk = bks.filter(function (r) { return !bkActive_(r, t); }).slice(-50);
      out.bookings = bks.filter(function (r) { return bkActive_(r, t) || closedBk.indexOf(r) >= 0; }).reverse().map(function (r) { return bkView_(r, t); });
    }
  }
  if (u.role === 'customer' && has('booking')) {
    // Customer hanya menerima papan tanpa nama, booking miliknya, dan aturan booking. Harga dan KPI tidak dikirim.
    var bt = Date.now(), bcfg = planConfig_(raw, db), bjobs = activeJobs_(db), bc = db.find('customers', function (x) { return String(x.code || '').toUpperCase() === String(u.store || '').toUpperCase(); });
    out.settings = { bookingMin: out.settings.bookingMin, bookingMax: out.settings.bookingMax, bookingMaxM: out.settings.bookingMaxM, capPct: out.settings.capPct };
    out.kpi = null;
    out.booking = { customer: bc ? { code: bc.code, name: bc.name } : null, board: bkBoard_(board_(bjobs, bt, bcfg), bc ? bc.id : -1),
      mine: bc ? db.filter('bookings', function (r) { return r.customer_id === bc.id; }).slice(-20).reverse().map(function (r) { return bkView_(r, bt); }) : [] };
  }
  if (has('input', 'produksi', 'stok', 'dashboard')) {
    var mp = materialPlan_(db);
    out.materials = { needs: mp.needs, booked: mp.booked };
    out.rolls = mp.lots.map(function (l) { return { lot: l.lot_code, sku: l.sku_code, bin: l.bin, left: l.qty_left }; });
    out.mainSkus = { dtf: candidates_(mp.skus, 'dtf', null), subp: candidates_(mp.skus, 'subp', null), cal: candidates_(mp.skus, 'cal', null) };
    out.fabrics = out.mainSkus.cal.map(function (code) { return { code: code, name: mp.skus.filter(function (k) { return k.code === code; })[0].name, free: freeOf_([code], mp.lots, mp.booked) }; });
  }
  if (has('produksi', 'stok')) out.film = filmState_(db, dayStart_(out.today, cal));
  if (has('produksi', 'stok', 'dashboard')) out.supply = supplyState_(db, dayStart_(out.today, cal));
  // Maintenance mesin: yang berjalan (mesin tidak mencetak) dan riwayat terakhir.
  if (has('produksi', 'dashboard', 'papan', 'input')) out.maintenance = maintState_(db, cal);
  if (has('loss', 'dashboard', 'laporan')) out.loss = db.filter('logs', function (l) { return l.type !== 'Geser Slot'; }).slice(-300).reverse().map(function (l) { return { logId: l.id, id: l.order_no, type: l.type, reason: l.reason, value: l.value, count: l.counted, at: l.at }; });
  var driveIds = {};
  if (has('qc', 'produksi')) db.all('files').forEach(function (f) { if (f.kind === 'qc_photo') driveIds[f.key] = f.drive_id; });
  if (has('qc', 'produksi')) out.qcReports = db.all('qc_reports').slice(-60).map(function (r) { return { id: r.id, machine: r.machine, day: r.day, ng: JSON.parse(r.ng), note: r.note || '', action: r.action || '', photos: JSON.parse(r.photos).map(function (p) { return { label: p.label, key: p.key, drive: driveIds[p.key] || null }; }), status: r.status, by: r.by_user, at: r.at, approvedBy: r.approved_by, leaderNote: r.leader_note || '' }; });
  if (master) {
    out.users = db.all('users').map(function (x) { return { id: x.id, code: x.code, name: x.name, role: x.role, store: x.store, active: x.active, must_change_password: x.must_change_password }; });
    Object.keys(ACCESS_DEFAULT).forEach(function (r) { out.access[r] = pages_(db, r); });
  }
  return { status: 200, data: out };
}

// ---------- Rute ----------
// Akun customer wajib menunjuk kode customer yang ada di Database Customer.
function bkCustCode_(db, code) {
  var c = String(code || '').trim().toUpperCase();
  var x = c ? db.find('customers', function (y) { return String(y.code || '').toUpperCase() === c; }) : null;
  if (!x) throw err_(400, 'Akun customer wajib diisi kode customer yang ada di Database Customer');
  return x.code;
}
function findUser_(db, code) { var c = String(code).toUpperCase(); return db.find('users', function (u) { return u.code.toUpperCase() === c; }); }
function addUser_(db, code, name, role, store, password, mustChange) {
  var h = hashPassword_(password);
  return db.insert('users', { code: code, name: name, role: role, store: store, active: 1, pass_hash: h.hash, pass_salt: h.salt, pass_iter: h.iter, must_change_password: mustChange, session_epoch: 0, created_at: Date.now() });
}

function route_(req, holder) {
  var method = req.method, path = String(req.path || '').split('?')[0], b = req.body || {};
  var db = makeStore_(), ctx = { db: db, user: null }, m;
  if (holder) holder.ctx = ctx;

  if (method === 'GET' && path === '/api/public/info') {
    var s = numeric_(settings_(db));
    return { status: 200, data: { settings: { priceDtf: s.priceDtf, priceSub120: s.priceSub120, priceSub160: s.priceSub160, priceSub180: s.priceSub180 } } };
  }
  if (method === 'GET' && (m = /^\/api\/public\/track\/([A-Za-z0-9_-]{20,64}|[Rr][Ss]-[0-9A-Za-z]{5}-[0-9A-Za-z]{5})$/.exec(path))) {
    var resi = /^rs-/i.test(m[1]) ? m[1].toUpperCase() : m[1];
    var o = db.find('orders', function (x) { return x.track_code === resi; });
    if (!o) throw err_(404, 'Resi tidak ditemukan');
    var estimate = null;
    if (['antrian', 'produksi', 'curing'].indexOf(o.status) >= 0) {
      var raw = settings_(db), norm = numeric_(raw)[NORM_KEY[o.stage]];
      if (norm) {
        var cal = calendar_(raw), cursor = Date.now();
        var q = db.filter('orders', function (x) { return x.stage === o.stage && ['antrian', 'produksi', 'curing'].indexOf(x.status) >= 0 && !curingAfterPrint_(x); })
          .sort(function (a, c) { return (c.status !== 'antrian') - (a.status !== 'antrian') || c.priority - a.priority || a.approved_at - c.approved_at || a.id - c.id; });
        for (var i = 0; i < q.length; i++) {
          var end = addWork_(q[i].status === 'antrian' ? cursor : q[i].started_at, (q[i].rework_m == null ? q[i].meter : q[i].rework_m) * norm, cal);
          cursor = Math.max(cursor, end);
          if (q[i].id === o.id) { estimate = end; break; }
        }
      }
    }
    return { status: 200, data: { service: o.service, items: JSON.parse(o.items).map(function (i) { return { name: i.name, qty: i.qty, unit: i.unit }; }), status: o.status, estimate: estimate } };
  }

  if (method === 'POST' && path === '/api/bootstrap') {
    var props = PropertiesService.getScriptProperties(), secret = props.getProperty('BOOTSTRAP_TOKEN');
    if (!secret || secret.length < 16) throw err_(503, 'Bootstrap belum diaktifkan');
    if (sha_(str_(b, 'token', 200)) !== sha_(secret)) throw err_(403, 'Token bootstrap salah');
    if (db.find('users', function (u) { return u.role === 'master'; })) throw err_(403, 'Master sudah ada');
    var problem = passwordProblem_(b.password);
    if (problem) throw err_(400, problem);
    addUser_(db, str_(b, 'username', 32).toUpperCase(), str_(b, 'full_name', 120), 'master', null, b.password, 0);
    return { status: 200, data: { ok: true } };
  }

  if (method === 'POST' && path === '/api/auth/login') {
    var code = str_(b, 'username', 32), password = str_(b, 'password', 200);
    var cache = CacheService.getScriptCache(), ck = 'fail:' + code.toUpperCase(), fails = Number(cache.get(ck) || 0);
    if (fails >= 5) throw err_(429, 'Terlalu banyak percobaan login. Coba lagi beberapa menit lagi.');
    var u = findUser_(db, code);
    if (!u || !verifyPassword_(password, u) || !u.active) { cache.put(ck, String(fails + 1), 900); throw err_(401, 'Username atau password salah'); }
    cache.remove(ck);
    db.remove('sessions', function (x) { return x.expires_at < Date.now(); });
    var token = random_(32);
    db.insert('sessions', { id: sha_(token), user_id: u.id, epoch: u.session_epoch, created_at: Date.now(), expires_at: Date.now() + SESSION_TTL_MS });
    return { status: 200, data: { token: token, role: u.role, code: u.code, must_change_password: !!u.must_change_password } };
  }

  // ---- Wajib login ----
  if (!req.token) throw err_(401, 'Belum login');
  var sid = sha_(String(req.token));
  var session = db.find('sessions', function (x) { return x.id === sid; });
  var me = session && db.find('users', function (x) { return x.id === session.user_id; });
  if (!me || session.expires_at < Date.now() || !me.active || session.epoch !== me.session_epoch) throw err_(401, 'Sesi tidak berlaku, silakan login lagi');
  ctx.user = me;

  if (path === '/api/auth/me' && method === 'GET') return { status: 200, data: { id: me.id, code: me.code, name: me.name, role: me.role, store: me.store, must_change: !!me.must_change_password, csrf: 'sheets' } };
  if (path === '/api/auth/logout' && method === 'POST') { db.remove('sessions', function (x) { return x.id === sid; }); return { status: 200, data: { ok: true } }; }
  if (path === '/api/auth/change-password' && method === 'POST') {
    var cur = str_(b, 'current_password', 200), next = str_(b, 'new_password', 200), p = passwordProblem_(next);
    if (p) throw err_(400, p);
    if (!verifyPassword_(cur, me)) throw err_(403, 'Password saat ini salah');
    if (cur === next) throw err_(400, 'Password baru harus berbeda');
    var h = hashPassword_(next);
    db.update('users', me, { pass_hash: h.hash, pass_salt: h.salt, pass_iter: h.iter, must_change_password: 0, session_epoch: me.session_epoch + 1 });
    db.remove('sessions', function (x) { return x.user_id === me.id; });
    audit_(ctx, 'password_changed');
    return { status: 200, data: { ok: true, relogin: true } };
  }
  if (me.must_change_password) throw err_(403, 'Password awal wajib diganti terlebih dahulu');

  if (path === '/api/state' && method === 'GET') return state_(ctx);
  if (path === '/api/orders' && method === 'POST') return createOrder_(ctx, b);
  if (method === 'POST' && (m = /^\/api\/orders\/(\d+)\/([a-z-]+)$/.exec(path))) return orderAction_(ctx, Number(m[1]), m[2], b);

  if (method === 'POST' && path === '/api/analytics') return analytics_(ctx, b);
  if (method === 'POST' && path === '/api/analytics/note') return analyticsNote_(ctx, b);
  if (method === 'POST' && path === '/api/report') return rangeReport_(ctx, b);
  if (method === 'POST' && (m = /^\/api\/customers\/(pick|search|bulk|update)$/.exec(path))) return customers_(ctx, m[1], b);
  if (method === 'POST' && (path === '/api/daily' || path === '/api/daily/submit')) return daily_(ctx, path === '/api/daily/submit', b);
  if (method === 'POST' && (m = /^\/api\/capacity\/(check|loss|overtime|shift)$/.exec(path))) return capacityRoute_(ctx, m[1], b);

  if (path === '/api/files/upload' && method === 'POST') {
    var kind = one_(b, 'kind', ['artwork', 'qc_photo']);
    if ((kind === 'artwork' ? ['master', 'cs', 'store'] : ['master', 'op', 'qc', 'spv']).indexOf(me.role) < 0) throw err_(403, 'Tidak punya hak akses');
    var name = str_(b, 'file_name', 200).replace(/[^\w.\- ]/g, '_').slice(0, 120) || 'file';
    var type = typeof b.content_type === 'string' && b.content_type.length < 100 ? b.content_type : 'application/octet-stream';
    var photo = kind === 'qc_photo', limit = photo ? MAX_PHOTO_BYTES : MAX_FILE_BYTES;
    if (photo && !PHOTO_TYPES.test(type)) throw err_(400, 'Foto QC harus berupa gambar JPG, PNG, WEBP, atau HEIC');
    var bytes = Utilities.base64Decode(str_(b, 'data', Math.ceil(limit * 4 / 3) + 8));
    if (!bytes.length || bytes.length > limit) throw err_(400, 'Ukuran file maksimal ' + limit / 1048576 + ' MB' + (photo ? '' : '. File lebih besar: bagikan tautan Drive.'));
    var folder = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER_ID'));
    var driveName = name;
    if (photo) {
      // SDP Print Hub - File / QC Pagi / yyyy-MM / yyyy-MM-dd
      var local = new Date(Date.now() + calendar_(settings_(db)).offsetMin * 60000).toISOString();
      var day = local.slice(0, 10), label = String(opt_(b, 'label', 100) || 'foto').replace(/[^\w.\- ]/g, '_').replace(/ +/g, '-');
      folder = childFolder_(childFolder_(childFolder_(folder, 'QC Pagi'), day.slice(0, 7)), day);
      driveName = day + '_' + local.slice(11, 19).replace(/:/g, '') + '_' + label + '_' + me.code + (/\.[A-Za-z0-9]{3,4}$/.exec(name) || ['.jpg'])[0];
    }
    var file = folder.createFile(Utilities.newBlob(bytes, type, driveName));
    var shared = false;
    if (photo) {
      // Seperti WOS: siapa pun yang memegang tautan dapat melihat. Hanya foto QC; berkas customer tetap privat.
      try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); shared = true; }
      catch (e) { console.warn('Berbagi tautan ditolak oleh pengaturan akun Google: ' + e.message); }
    }
    var key = kind + '/' + random_(16);
    db.insert('files', { key: key, kind: kind, file_name: driveName, content_type: type, size_bytes: bytes.length, uploaded_by: me.id, uploaded_at: Date.now(), confirmed: 1, drive_id: file.getId() });
    audit_(ctx, 'file_uploaded', 'file', key);
    return { status: 201, data: { ok: true, key: key, file_name: driveName, size_bytes: bytes.length, drive_id: photo ? file.getId() : null, shared: shared } };
  }
  if (path === '/api/files/upload-part' && method === 'POST') {
    if (['master', 'cs', 'store'].indexOf(me.role) < 0) throw err_(403, 'Tidak punya hak akses');
    var pTotal = num_(b, 'total_size'), pIdx = num_(b, 'index', true);
    if (pTotal % 1 !== 0 || pTotal <= 0 || pTotal > MAX_BIG_BYTES) throw err_(400, 'Ukuran file maksimal ' + MAX_BIG_BYTES / 1048576 + ' MB. File lebih besar: bagikan tautan Drive.');
    if (pIdx % 1 !== 0 || pIdx < 0) throw err_(400, 'Urutan potongan tidak valid');
    var pBytes = Utilities.base64Decode(str_(b, 'data', Math.ceil(PART_BYTES * 4 / 3) + 8));
    if (!pBytes.length || pBytes.length > PART_BYTES) throw err_(400, 'Potongan berkas terlalu besar');
    var pRow;
    if (pIdx === 0) {
      var pName = str_(b, 'file_name', 200).replace(/[^\w.\- ]/g, '_').slice(0, 120) || 'file';
      var pType = typeof b.content_type === 'string' && b.content_type.length < 100 ? b.content_type : 'application/octet-stream';
      pRow = db.insert('files', { key: 'artwork/' + random_(16), kind: 'artwork', file_name: pName, content_type: pType, size_bytes: 0, uploaded_by: me.id, uploaded_at: Date.now(), confirmed: 0, drive_id: '[]' });
    } else {
      var pKey = str_(b, 'key', 80);
      pRow = db.find('files', function (x) { return x.key === pKey && x.kind === 'artwork' && x.uploaded_by === me.id && x.confirmed === 0; });
      if (!pRow) throw err_(404, 'Unggahan tidak ditemukan');
    }
    var pIds = JSON.parse(pRow.drive_id || '[]');
    if (pIds.length !== pIdx) throw err_(409, 'Urutan potongan tidak sesuai');
    var pSize = (pRow.size_bytes || 0) + pBytes.length, pLast = b.last === true;
    if (pSize > pTotal || (pLast && pSize !== pTotal)) throw err_(400, 'Ukuran berkas tidak cocok');
    var pFolder = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER_ID'));
    pIds.push(pFolder.createFile(Utilities.newBlob(pBytes, 'application/octet-stream', pRow.file_name + '.part' + ('000' + pIdx).slice(-3))).getId());
    db.update('files', pRow, { drive_id: JSON.stringify(pIds), size_bytes: pSize, confirmed: pLast ? 1 : 0 });
    if (pLast) audit_(ctx, 'file_uploaded', 'file', pRow.key);
    return { status: 201, data: { ok: true, key: pRow.key, received: pSize, done: pLast } };
  }
  if (method === 'GET' && (m = /^\/api\/files\/artwork\/([A-Za-z0-9_-]+)\/part\/(\d+)$/.exec(path))) {
    var gf = db.find('files', function (x) { return x.key === 'artwork/' + m[1] && x.confirmed === 1; });
    if (!gf || ['master', 'manager', 'spv', 'cs', 'store', 'op'].indexOf(me.role) < 0 || (me.role === 'store' && gf.uploaded_by !== me.id)) throw err_(404, 'Data tidak ditemukan');
    var gIds = JSON.parse(gf.drive_id);
    if (!(Number(m[2]) < gIds.length)) throw err_(404, 'Potongan tidak ditemukan');
    return { status: 200, data: { data: Utilities.base64Encode(DriveApp.getFileById(gIds[Number(m[2])]).getBlob().getBytes()) } };
  }
  if (method === 'GET' && (m = /^\/api\/files\/(artwork|qc_photo)\/([A-Za-z0-9_-]+)$/.exec(path))) {
    var f = db.find('files', function (x) { return x.key === m[1] + '/' + m[2]; });
    var readers = m[1] === 'artwork' ? ['master', 'manager', 'spv', 'cs', 'store', 'op'] : ['master', 'manager', 'spv', 'op', 'qc'];
    if (!f || readers.indexOf(me.role) < 0 || (me.role === 'store' && f.uploaded_by !== me.id)) throw err_(404, 'Data tidak ditemukan');
    // Berkas Drive tetap privat; isinya dikirim hanya setelah hak akses diperiksa.
    // Berkas besar tersimpan per potongan: layar mengambilnya satu per satu.
    if (String(f.drive_id).charAt(0) === '[') return { status: 200, data: { file_name: f.file_name, content_type: f.content_type, parts: JSON.parse(f.drive_id).length, size_bytes: f.size_bytes } };
    return { status: 200, data: { file_name: f.file_name, content_type: f.content_type, data: Utilities.base64Encode(DriveApp.getFileById(f.drive_id).getBlob().getBytes()) } };
  }

  if (path === '/api/qc/morning' && method === 'POST') {
    allow_(ctx, ['op', 'qc', 'spv'], 'qc');
    var machine = one_(b, 'machine', ['dtf', 'subp', 'cal']), def = MORNING[machine];
    if (!(Array.isArray(b.answers) && b.answers.length === def[0] && b.answers.every(function (x) { return x === 'OK' || x === 'NG'; }))) throw err_(400, 'Setiap butir wajib dipilih OK atau Tidak sesuai');
    var ng = MORNING_TEXT[machine].filter(function (_, i) { return b.answers[i] === 'NG'; });
    var photos = def[1].map(function (label) {
      var ph = (Array.isArray(b.photos) ? b.photos : []).filter(function (x) { return x && x.label === label; })[0];
      if (!ph || typeof ph.key !== 'string') throw err_(400, 'Lampirkan foto ' + label);
      checkFile_(ctx, ph.key, 'qc_photo');
      return { label: label, key: ph.key };
    });
    EXTRA_PHOTOS.forEach(function (label) {
      var extra = (Array.isArray(b.photos) ? b.photos : []).filter(function (x) { return x && x.label === label; })[0];
      if (!extra) return;
      if (typeof extra.key !== 'string') throw err_(400, 'Foto ' + label + ' tidak ditemukan');
      checkFile_(ctx, extra.key, 'qc_photo');
      photos.push({ label: label, key: extra.key });
    });
    var note = opt_(b, 'note', 1500), act = opt_(b, 'action', 1500);
    if (ng.length && (!note || !act)) throw err_(400, 'Temuan dan tindakan awal wajib diisi');
    var day = localDay_(Date.now(), calendar_(settings_(db)));
    var today = db.filter('qc_reports', function (r) { return r.machine === machine && r.day === day; });
    if (today.length && today[today.length - 1].status !== 'tahan') throw err_(409, 'Laporan hari ini sudah dikirim');
    var rec = db.insert('qc_reports', { machine: machine, day: day, answers: JSON.stringify(b.answers), ng: JSON.stringify(ng), note: note, action: act, photos: JSON.stringify(photos), status: 'menunggu', by_user: me.code, at: Date.now() });
    audit_(ctx, 'qc_morning', 'qc', rec.id);
    return { status: 201, data: { ok: true } };
  }
  if (method === 'POST' && (m = /^\/api\/qc\/morning\/(\d+)\/decide$/.exec(path))) {
    allow_(ctx, ['spv'], 'qc');
    var decision = one_(b, 'decision', ['siap', 'tahan']), ln = opt_(b, 'note', 1500);
    if (decision === 'tahan' && !ln) throw err_(400, 'Alasan tahan produksi wajib diisi');
    var r = db.find('qc_reports', function (x) { return x.id === Number(m[1]); });
    if (!r) throw err_(404, 'Laporan QC tidak ditemukan');
    if (r.status !== 'menunggu') throw err_(409, 'Laporan ini sudah diputuskan');
    if (decision === 'siap' && JSON.parse(r.ng).length) throw err_(409, 'Ada butir tidak sesuai. Operator perbaiki lalu kirim QC baru');
    db.update('qc_reports', r, { status: decision, approved_by: me.code, approved_at: Date.now(), leader_note: ln });
    audit_(ctx, 'qc_morning_' + decision, 'qc', r.id);
    return { status: 200, data: { ok: true } };
  }

  if (path === '/api/customers/import' && method === 'POST') {
    allow_(ctx, ['crm'], 'pelanggan');
    if (!Array.isArray(b.rows) || !b.rows.length || b.rows.length > 2000) throw err_(400, 'Isi 1 sampai 2000 baris');
    var rows = b.rows.map(function (row, i) {
      try { return { code: str_(row, 'code', 40).toUpperCase(), name: str_(row, 'name', 150), wa: str_(row, 'wa', 40) }; }
      catch (e) { throw err_(400, 'Baris ' + (i + 1) + ': kode, nama, dan WhatsApp wajib diisi'); }
    });
    var have = {}, added = 0;
    db.all('customers').forEach(function (c) { have[c.code] = true; });
    rows.forEach(function (c) {
      if (have[c.code]) return;
      have[c.code] = true; added++;
      db.insert('customers', { code: c.code, name: c.name, wa: c.wa, source: 'Tigalapan Kaos', status: 'aktif', verified_by: me.code, verified_at: Date.now(), created_at: Date.now() });
    });
    audit_(ctx, 'customers_imported', 'customer', null, { added: added });
    return { status: 201, data: { ok: true, added: added, skipped: rows.length - added } };
  }
  if (method === 'POST' && path === '/api/moka/sync') {
    allow_(ctx, ['cs', 'fat', 'spv', 'manager'], 'bayar');
    return { status: 200, data: mokaSync_(db) };
  }
  if (method === 'POST' && path === '/api/stock/adjustment') return adjustment_(ctx, b);
  if (method === 'POST' && (m = /^\/api\/stock\/(sku|bin|gr|fix|putaway|use|reclass|empty|adjust)$/.exec(path))) return inventory_(ctx, m[1], b);
  if (method === 'POST' && (m = /^\/api\/cycle\/(baseline|start|count|post|cancel)$/.exec(path))) return cycle_(ctx, m[1], b);
  if (method === 'POST' && (m = /^\/api\/film\/(load|activity|unload|report|day)$/.exec(path))) return film_route_(ctx, m[1], b);
  if (method === 'POST' && (m = /^\/api\/supply\/(load|unload)$/.exec(path))) return supply_route_(ctx, m[1], b);
  if (method === 'POST' && (m = /^\/api\/maintenance\/(start|extend|end)$/.exec(path))) return maintenance_(ctx, m[1], b);
  if (method === 'POST' && path === '/api/bookings') return bookings_(ctx, null, 'create', b);
  if (method === 'POST' && (m = /^\/api\/bookings\/(\d+)\/(cancel|link)$/.exec(path))) return bookings_(ctx, m[1], m[2], b);
  if (method === 'PUT' && (m = /^\/api\/stock\/sku\/([A-Za-z0-9._-]+)$/.exec(path))) {
    allow_(ctx, KEEPERS_, 'stok');
    var min = num_(b, 'min', true);
    var sku = db.find('skus', function (x) { return x.code === m[1]; });
    if (!sku) throw err_(404, 'SKU tidak ditemukan');
    var patch = { min_stock: min }, ro = reorder_(b), pk2 = pack_(b), pm = perM_(b);
    if (ro !== undefined) patch.reorder_pcs = ro;
    if (pk2 !== undefined) patch.pack_qty = pk2;
    if (pm !== undefined) patch.use_per_m = pm;
    if (b.kind != null) {
      patch.kind = one_(b, 'kind', ['rm', 'fg', 'svc']);
      if (patch.kind === 'svc' && db.find('lots', function (l) { return l.sku_code === sku.code && l.status !== 'habis'; })) throw err_(409, 'SKU masih punya stok, tidak bisa dijadikan jasa');
    }
    db.update('skus', sku, patch);
    audit_(ctx, 'sku_updated', 'sku', sku.code, { min: min, kind: patch.kind, reorder: ro, pack: pk2, perM: pm });
    return { status: 200, data: { ok: true } };
  }

  if (path === '/api/admin/users' && method === 'POST') {
    allow_(ctx, []);
    var nc = str_(b, 'code', 32).toUpperCase();
    if (!/^[A-Z0-9._-]{3,32}$/.test(nc)) throw err_(400, 'Kode 3 sampai 32 huruf, angka, titik, atau garis');
    var role = one_(b, 'role', ROLES), pp = passwordProblem_(b.password);
    if (pp) throw err_(400, pp);
    if (findUser_(db, nc)) throw err_(409, 'Kode sudah dipakai');
    var nstore = opt_(b, 'store', 100);
    if (role === 'customer') nstore = bkCustCode_(db, nstore);
    var nu = addUser_(db, nc, str_(b, 'name', 120), role, nstore, b.password, 1);
    audit_(ctx, 'user_created', 'user', nu.id, { role: role });
    return { status: 201, data: { ok: true } };
  }
  if (method === 'PATCH' && (m = /^\/api\/admin\/users\/(\d+)$/.exec(path))) {
    allow_(ctx, []);
    var target = db.find('users', function (x) { return x.id === Number(m[1]); });
    if (!target) throw err_(404, 'Data tidak ditemukan');
    if (target.id === me.id) throw err_(403, 'Gunakan menu Akun Saya untuk akun sendiri');
    var patch = {};
    if (b.active !== undefined) patch.active = b.active ? 1 : 0;
    if (b.role !== undefined) patch.role = one_(b, 'role', ROLES);
    if (b.name !== undefined) patch.name = str_(b, 'name', 120);
    if (b.store !== undefined) patch.store = opt_(b, 'store', 100);
    if ((patch.role || target.role) === 'customer' && (b.store !== undefined || b.role !== undefined)) patch.store = bkCustCode_(db, b.store !== undefined ? patch.store : target.store);
    if (b.new_password !== undefined) {
      var np = passwordProblem_(b.new_password);
      if (np) throw err_(400, np);
      var nh = hashPassword_(b.new_password);
      patch.pass_hash = nh.hash; patch.pass_salt = nh.salt; patch.pass_iter = nh.iter; patch.must_change_password = 1;
    }
    if (!Object.keys(patch).length) throw err_(400, 'Tidak ada perubahan');
    patch.session_epoch = target.session_epoch + 1;
    db.update('users', target, patch);
    db.remove('sessions', function (x) { return x.user_id === target.id; });
    audit_(ctx, 'user_updated', 'user', target.id);
    return { status: 200, data: { ok: true } };
  }
  if (path === '/api/admin/access' && method === 'PUT') {
    allow_(ctx, []);
    var ar = one_(b, 'role', ROLES.filter(function (x) { return x !== 'master' && x !== 'customer'; }));
    if (!Array.isArray(b.pages) || !b.pages.length || !b.pages.every(function (x) { return GRANTABLE.indexOf(x) >= 0; })) throw err_(400, 'Daftar menu tidak valid (minimal satu)');
    var list = JSON.stringify(b.pages.filter(function (x, i) { return b.pages.indexOf(x) === i; }));
    var row = db.find('role_access', function (x) { return x.role === ar; });
    if (row) db.update('role_access', row, { pages: list }); else db.insert('role_access', { role: ar, pages: list });
    audit_(ctx, 'access_updated', 'role', ar, b.pages);
    return { status: 200, data: { ok: true } };
  }
  if (path === '/api/admin/access' && method === 'DELETE') {
    allow_(ctx, []);
    db.remove('role_access', function () { return true; });
    return { status: 200, data: { ok: true } };
  }
  if (path === '/api/admin/settings' && method === 'PUT') {
    allow_(ctx, []);
    var keys = Object.keys(b);
    if (!keys.length) throw err_(400, 'Tidak ada perubahan');
    keys.forEach(function (key2) {
      var v = b[key2];
      if (['priceDtf', 'priceSub120', 'priceSub160', 'priceSub180', 'normDtf', 'normSubPrint', 'normPress', 'capPct', 'holdMin', 'finDtf', 'cureDtf', 'finSub', 'filmGapCm', 'filmNameCm', 'filmNozzleCm', 'filmQcCm', 'filmNewCm', 'filmEndCm', 'work_blocks', 'shift2_start', 'kpi', 'bookingMin', 'bookingMax', 'bookingMaxM'].indexOf(key2) < 0) throw err_(400, 'Pengaturan "' + key2 + '" tidak dikenal');
      if (key2 === 'kpi') { b.kpi = kpiCheck_(v); return; }
      if (key2 === 'shift2_start') { if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw err_(400, 'Jam mulai shift 2 ditulis seperti 16:30'); return; }
      if (key2 === 'work_blocks') { if (typeof v !== 'string' || !validBlocks_(v)) throw err_(400, 'Jam produksi ditulis seperti 09:00-12:00,13:00-21:30'); return; }
      if (key2 === 'capPct' && v !== null && v > 100) throw err_(400, 'Persen kapasitas maksimal 100');
      if (key2 === 'bookingMin' && v !== null && !(typeof v === 'number' && v % 1 === 0 && v >= 1 && v <= 1440)) throw err_(400, 'Batas waktu booking diisi 1 sampai 1440 menit');
      if (key2 === 'bookingMax' && v !== null && !(typeof v === 'number' && v % 1 === 0 && v >= 1 && v <= 20)) throw err_(400, 'Booking aktif per customer diisi 1 sampai 20');
      if ((key2 === 'filmGapCm' || key2 === 'filmNameCm') && v !== null) { if (!(typeof v === 'number' && v >= 0 && v <= 20)) throw err_(400, 'Margin film diisi 0 sampai 20 cm'); return; }
      if (['filmNozzleCm', 'filmQcCm', 'filmNewCm', 'filmEndCm'].indexOf(key2) >= 0 && v !== null) { if (!(typeof v === 'number' && v >= 0 && v <= 500)) throw err_(400, 'Potongan PET film diisi 0 sampai 500 cm'); return; }
      if (v !== null && !(typeof v === 'number' && isFinite(v) && v > 0 && v < 1e9)) throw err_(400, 'Nilai "' + key2 + '" harus angka lebih dari 0, atau kosong');
      if (key2 === 'priceDtf' && v === null) throw err_(400, 'Harga DTF tidak boleh kosong');
      if (key2.indexOf('price') === 0 && v !== null && v % 1 !== 0) throw err_(400, 'Harga rupiah harus bilangan bulat');
    });
    keys.forEach(function (key2) {
      var row2 = db.find('settings', function (x) { return x.key === key2; }), val = b[key2] === null ? '' : String(b[key2]);
      if (row2) db.update('settings', row2, { value: val }); else db.insert('settings', { key: key2, value: val });
    });
    audit_(ctx, 'settings_updated', 'settings', null, b);
    return { status: 200, data: { ok: true } };
  }
  if (path.indexOf('/api/manage/') === 0) return manage_(ctx, method, path, b);
  throw err_(404, 'Endpoint tidak ditemukan');
}

// Semua perubahan diserialkan dengan kunci skrip: berfungsi sebagai transaksi.
// Aksi yang meminta withState mendapat data layar terbaru dalam jawaban yang sama,
// sehingga aplikasi tidak perlu memanggil /api/state lagi (hemat satu perjalanan ke Google).
function withState_(req, res, holder) {
  var ctx = holder.ctx, path = String(req.path || '');
  if (!req.withState || req.method === 'GET' || res.status >= 300 || !ctx || !ctx.user || path.indexOf('/api/auth/') === 0) return res;
  if (ctx.user.must_change_password || !ctx.user.active) return res;
  try { res.state = state_(ctx).data; } catch (e) { console.error(e && e.stack ? e.stack : e); }
  return res;
}
function handle_(req) {
  var lock = null, holder = {};
  try {
    if (req.method !== 'GET') { lock = LockService.getScriptLock(); lock.waitLock(25000); }
    var res = route_(req, holder);
    if (lock) { SpreadsheetApp.flush(); lock.releaseLock(); lock = null; }
    return withState_(req, res, holder);
  } catch (e) {
    if (e.status) return { status: e.status, data: { error: e.message } };
    console.error(e && e.stack ? e.stack : e);
    return { status: 500, data: { error: 'Terjadi kesalahan pada server' } };
  } finally {
    if (lock) lock.releaseLock();
  }
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function doPost(e) {
  var req;
  try { req = JSON.parse(e.postData.contents); } catch (x) { return json_({ status: 400, data: { error: 'Body tidak valid' } }); }
  return json_(handle_(req));
}
function doGet() { return json_({ status: 200, data: { app: 'SDP Print Hub', backend: 'spreadsheet' } }); }

// ---------- Moka POS: tarik nota DTF (hanya baca) ----------
// Script properties: MOKA_ACCESS_TOKEN, MOKA_REFRESH_TOKEN, MOKA_OUTLET_IDS (ID outlet dipisah koma),
// opsional MOKA_CLIENT_ID dan MOKA_CLIENT_SECRET untuk memperpanjang token otomatis.
var MOKA_API = 'https://api.mokapos.com';
var MOKA_LOOKBACK_S = 2 * 86400; // sinkron pertama: 2 hari ke belakang
// Bahan baku DTF yang ikut terdaftar di Moka (tinta, PET film, powder, cairan) bukan order cetak.
var MOKA_RM_RE_ = /^(TINTA|PET FILM|POWDER|CAIRAN)\b/i, MOKA_RM_SKU_RE_ = /^SDP-DTF-(FLM|INK|PWD|CLN)-/i;
function mokaIsDtf_(c) {
  var name = String(c.item_name || ''), cat = String(c.category_name || ''), sku = String(c.sku || '');
  if (/DEFECT|BUNDLING|REJECT|RAW MATERIAL/i.test(name + ' ' + cat) || MOKA_RM_RE_.test(name.trim()) || MOKA_RM_SKU_RE_.test(sku.trim())) return false;
  return /MAKLON DTF/i.test(cat) || /\bDTF\b/i.test(name) || /^SDP-DTF-/i.test(sku.trim());
}
// Ringkas satu nota Moka: hanya baris DTF yang disimpan. null = nota tanpa item DTF.
function mokaNote_(p, outletName) {
  var lines = (p.checkouts || []).filter(mokaIsDtf_);
  if (!lines.length) return null;
  var items = lines.map(function (c) { var v = { name: c.item_name, qty: Number(c.quantity) || 0, net: Number(c.net_sales) || 0, refunded: Number(c.refunded_quantity) || 0 }, sku = String(c.sku || '').trim().toUpperCase().slice(0, 40); if (sku) v.sku = sku; return v; });
  return {
    payment_no: String(p.payment_no || '').toUpperCase(), outlet_id: String(p.outlet_id || ''), outlet: outletName || '',
    created_at: Date.parse(p.created_at) || Date.now(), customer: String(p.customer_name || '').slice(0, 150),
    total: Number(p.total_collected) || 0, dtf_total: items.reduce(function (a, i) { return a + i.net; }, 0),
    items: JSON.stringify(items), refunded: p.is_refunded ? 1 : 0, paid: mokaPaid_(p) ? 1 : 0
  };
}
// Nota dianggap lunas di Moka bila uang sudah diterima penuh (invoice: catatan pembayaran >= total).
function mokaPaid_(p) {
  var total = Number(p.total_collected) || 0;
  if (!(total > 0) || p.is_refunded) return false;
  if (p.payment_type !== 'invoice') return true;
  return (p.invoice_payment_records || []).reduce(function (a, r) { return a + (Number(r.amount_received) || 0); }, 0) >= total;
}
// Item Moka ke SKU SDPHUB. Urutan: kolom SKU di Moka (sama dengan kode SKU SDPHUB), lalu nama item tanpa akhiran "(int)" = nama SKU.
// Ukuran retail punya panjang film dari tata letak kanvas; item DTF lain (HURUF, CUSTOM) belum punya ukuran: area 0, CS isi di Ubah order Moka.
var MOKA_MAKLON_SKU_ = 'SDP-DTF-MKL-CM';
var MOKA_SIZE_SKU_ = { 'SDP-DTF-FG-LOGO': 'DTF Logo', 'SDP-DTF-FG-A': 'DTF A', 'SDP-DTF-FG-B': 'DTF B', 'SDP-DTF-FG-C': 'DTF C', 'SDP-DTF-FG-D': 'DTF D' };
function mokaBaseName_(name) { return mokaNorm_(String(name || '').replace(/\(\s*INT(ERNAL)?\s*\)/ig, ' ')); }
function mokaSkuOf_(line, skus) {
  var list = skus || SKU_FG_SEED.map(function (k) { return { code: k[0], name: k[1] }; });
  var code = String(line.sku || '').trim().toUpperCase();
  if (code && list.some(function (k) { return k.code === code; })) return code;
  var n = mokaBaseName_(line.name);
  var hit = n ? list.filter(function (k) { return mokaNorm_(k.name) === n; })[0] : null;
  return hit ? hit.code : null;
}
// MAKLON DTF dinotakan di Moka dalam cm (500 = 5 m, Rp230/cm). Order SDPHUB menyimpan meter: qty / 100.
function mokaMaklonM_(qty) { return qty / 100; }
// Item order dari baris DTF nota Moka. MAKLON DTF: qty dalam cm (Moka: 500 = 5 meter). Ukuran retail: pcs, panjang film dari tata letak kanvas.
function mokaItems_(lines, skus) {
  var items = [], maklon = false, unknown = 0;
  lines.forEach(function (i) {
    var qty = (Number(i.qty) || 0) - (Number(i.refunded) || 0), net = Number(i.net) || 0, key = mokaBaseName_(i.name);
    if (qty <= 0) return;
    var sku = mokaSkuOf_(i, skus);
    if (sku === MOKA_MAKLON_SKU_ || /MAKLON/.test(key)) { maklon = true; var m = round2_(mokaMaklonM_(qty)); items.push({ name: 'DTF maklon per meter', qty: m, unit: 'meter', price: m ? Math.round(net / m) : 0, meter: m, sku: MOKA_MAKLON_SKU_ }); return; }
    var size = sku && MOKA_SIZE_SKU_[sku], d = size && RETAIL[size], meter = 0;
    if (d) { var best = Infinity; [[d.w, d.l], [d.l, d.w]].forEach(function (pp) { var per = Math.floor(CANVAS_CM / pp[0]); if (per > 0) best = Math.min(best, Math.ceil(qty / per) * pp[1]); }); meter = best / 100; }
    else unknown++;
    var it = { name: size || String(i.name), qty: qty, unit: 'pcs', price: Math.round(net / qty), meter: meter };
    if (sku) it.sku = sku;
    items.push(it);
  });
  return { items: items, type: maklon ? 'maklon' : 'retail', unknown: unknown };
}
function mokaNorm_(t) { return String(t || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim(); }
// Cocokkan customer Moka ke database Print Hub: nama sama persis (tanpa tanda baca), atau kata pertama = kode customer.
function mokaCustomer_(db, name) {
  var n = mokaNorm_(name);
  if (!n) return null;
  var first = String(name).trim().split(/\s+/)[0].toUpperCase();
  return db.find('customers', function (c) { return c.status !== 'ditolak' && mokaNorm_(c.name) === n; }) ||
    db.find('customers', function (c) { return c.status !== 'ditolak' && String(c.code).toUpperCase() === first; }) || null;
}
// Isi otomatis order dari Moka: nama file = nama customer di nota, jumlah file 1, area print = meter nota.
function mokaFileName_(note) { return String(note.customer || 'Customer Moka').trim().slice(0, 300) || 'Customer Moka'; }
// Buat order dari nota Moka (status menunggu pelunasan; lunas langsung masuk antrian). null bila sudah ada.
function mokaOrder_(db, note) {
  if (db.find('orders', function (o) { return o.moka_ref === note.payment_no; })) return null;
  if (db.find('payments', function (p) { return p.moka_ref === note.payment_no; })) return null; // sudah dicatat CS di order manual
  var built = mokaItems_(JSON.parse(note.items || '[]'), db.all('skus'));
  if (!built.items.length) return null;
  var raw = settings_(db), s = numeric_(raw), cal = calendar_(raw), t = Date.now();
  var meter = round2_(built.items.reduce(function (a, i) { return a + i.meter; }, 0));
  var cu = mokaCustomer_(db, note.customer);
  var id = db.all('orders').reduce(function (m, o) { return Math.max(m, o.id); }, 0) + 1;
  var orderNo = 'SDP-' + localDay_(t, cal).slice(2).replace(/-/g, '') + '-' + ('00' + id).slice(-Math.max(3, String(id).length));
  var rec = db.insert('orders', {
    id: id, order_no: orderNo, track_code: newResi_(), type: built.type, service: 'dtf', customer_id: cu ? cu.id : null, customer_name: cu ? cu.name : (note.customer || 'Customer Moka'), wa: cu ? cu.wa : '',
    source: 'Moka', store: null, items: JSON.stringify(built.items), meter: meter, total: note.dtf_total, file_ref: mokaFileName_(note), file_key: null, deadline: null,
    note: 'Nota Moka ' + note.payment_no + (note.outlet ? ' · ' + note.outlet : '') + (built.unknown ? ' · ' + MOKA_NO_AREA_ : ''), status: 'bayar', stage: 'dtf', priority: 0, created_by: 'MOKA', created_at: t,
    request_key: 'moka:' + note.payment_no, files: 1, film_m: meter, moka_ref: note.payment_no
  });
  if (cu) db.update('customers', cu, { last_visit: localDay_(t, cal) });
  return rec;
}
var MOKA_NO_AREA_ = 'Ukuran item belum dikenal: CS isi area desain di Ubah order Moka';
// Order Moka yang belum mulai dicetak (boleh diubah dari nota / dibatalkan karena refund).
function mokaOpen_(o) { return o.source === 'Moka' && ['bayar', 'antrian'].indexOf(o.status) >= 0 && !o.started_at && o.rework_m == null; }
// Nota diubah di Moka (qty / item): order yang belum dicetak dihitung ulang. Selisih area print (margin dari CS) dipertahankan.
function mokaRecalc_(db, o, note) {
  if (!mokaOpen_(o)) return false;
  var built = mokaItems_(JSON.parse(note.items || '[]'), db.all('skus'));
  if (!built.items.length) return false;
  var meter = round2_(built.items.reduce(function (a, i) { return a + i.meter; }, 0)), extra = Math.max(0, (o.film_m == null ? o.meter : o.film_m) - o.meter);
  db.update('orders', o, { items: JSON.stringify(built.items), type: built.type, meter: meter, film_m: round2_(meter + extra), total: note.dtf_total });
  return true;
}
// Nota direfund di Moka: order yang belum dicetak dibatalkan (Loss Sales 'Customer batal'). Yang sudah dicetak hanya diberi catatan.
function mokaCancel_(db, o, note) {
  if (!o || o.status === 'ditolak') return false;
  var tag = 'REFUND di Moka';
  if (!mokaOpen_(o)) { if (String(o.note || '').indexOf(tag) < 0) db.update('orders', o, { note: ((o.note ? o.note + ' · ' : '') + tag).slice(0, 500) }); return false; }
  db.update('orders', o, { status: 'ditolak', note: ((o.note ? o.note + ' · ' : '') + tag).slice(0, 500) });
  db.insert('logs', { order_no: o.order_no, type: 'Loss Sales', reason: 'Customer batal (refund nota Moka ' + note.payment_no + ')', value: o.total, counted: 1, by_user: 'MOKA', at: Date.now() });
  return true;
}
// Lunas otomatis: pembayaran sebesar sisa tagihan, dicatat atas nama MOKA dengan nomor nota.
function mokaSettle_(db, o, note) {
  var left = o.total - paidOf_(db, o.id);
  if (left <= 0 || o.status === 'ditolak') return false;
  var pay = db.insert('payments', { order_id: o.id, amount: left, method: 'Moka', by_user: 'MOKA', at: Date.now(), request_key: 'moka:' + note.payment_no, moka_ref: note.payment_no });
  if (!note.payment_id) db.update('moka_notes', note, { payment_id: pay.id });
  release_(db, o);
  return true;
}
function mokaRefreshToken_(props) {
  var id = props.getProperty('MOKA_CLIENT_ID'), secret = props.getProperty('MOKA_CLIENT_SECRET'), refresh = props.getProperty('MOKA_REFRESH_TOKEN');
  if (!id || !secret || !refresh) return null;
  var res = UrlFetchApp.fetch(MOKA_API + '/oauth/token', { method: 'post', muteHttpExceptions: true, payload: { client_id: id, client_secret: secret, refresh_token: refresh, grant_type: 'refresh_token' } });
  if (res.getResponseCode() !== 200) { console.warn('Perpanjang token Moka gagal: ' + res.getResponseCode()); return null; }
  var t = JSON.parse(res.getContentText());
  props.setProperty('MOKA_ACCESS_TOKEN', t.access_token);
  if (t.refresh_token) props.setProperty('MOKA_REFRESH_TOKEN', t.refresh_token);
  return t.access_token;
}
function mokaGet_(props, url) {
  var token = props.getProperty('MOKA_ACCESS_TOKEN');
  var go = function (tk) { return UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + tk }, muteHttpExceptions: true }); };
  var res = go(token);
  if (res.getResponseCode() === 401) { var nt = mokaRefreshToken_(props); if (nt) res = go(nt); }
  if (res.getResponseCode() !== 200) throw err_(502, 'Moka menolak permintaan (' + res.getResponseCode() + '). Cek token dan ID outlet di Script properties.');
  return JSON.parse(res.getContentText());
}
// Menarik nota DTF baru dari setiap outlet. Aman dijalankan berulang: nota yang sudah ada diperbarui, tidak digandakan.
function mokaSync_(db) {
  var props = PropertiesService.getScriptProperties();
  var outlets = String(props.getProperty('MOKA_OUTLET_IDS') || '').split(',').map(function (x) { return x.trim(); }).filter(function (x) { return /^\d+$/.test(x); });
  if (!props.getProperty('MOKA_ACCESS_TOKEN') || !outlets.length) throw err_(409, 'Sambungan Moka belum diatur: isi MOKA_ACCESS_TOKEN dan MOKA_OUTLET_IDS di Script properties');
  var now = Math.floor(Date.now() / 1000), last = Number(props.getProperty('MOKA_SYNCED_AT')) || 0;
  var since = last ? last - 3600 : now - MOKA_LOOKBACK_S; // tumpang tindih 1 jam agar nota yang telat masuk tetap tertarik
  var byNo = {}, added = 0, seen = 0, orders = 0, settled = 0, cancelled = 0, updated = 0;
  var autoOrder = props.getProperty('MOKA_AUTO_ORDER') === '1', autoLunas = props.getProperty('MOKA_AUTO_LUNAS') === '1';
  db.all('moka_notes').forEach(function (n) { byNo[n.payment_no] = n; });
  outlets.forEach(function (oid) {
    var name = '';
    try { name = (mokaGet_(props, MOKA_API + '/v1/outlets/' + oid).data || {}).name || ''; } catch (e) { name = ''; }
    var url = MOKA_API + '/v2/outlets/' + oid + '/reports/get_latest_transactions?per_page=100&since=' + since + '&until=' + now, pages = 0;
    while (url && pages++ < 30) {
      var data = mokaGet_(props, url).data || {};
      (data.payments || []).forEach(function (p) {
        seen++;
        var v = mokaNote_(p, name);
        if (!v || !v.payment_no) return;
        var have = byNo[v.payment_no], changed = !!have && (have.items !== v.items || Number(have.dtf_total) !== v.dtf_total);
        if (have) db.update('moka_notes', have, { total: v.total, dtf_total: v.dtf_total, items: v.items, refunded: v.refunded, customer: v.customer, paid: v.paid, synced_at: Date.now() });
        else { v.payment_id = null; v.synced_at = Date.now(); have = byNo[v.payment_no] = db.insert('moka_notes', v); added++; }
        var ord = db.find('orders', function (o) { return o.moka_ref === have.payment_no; });
        if (have.refunded) { if (mokaCancel_(db, ord, have)) cancelled++; return; }
        if (ord && changed && mokaRecalc_(db, ord, have)) updated++;
        if (!ord && autoOrder) { ord = mokaOrder_(db, have); if (ord) orders++; }
        if (ord && autoLunas && have.paid && mokaSettle_(db, ord, have)) settled++;
      });
      url = data.completed === false && data.next_url ? String(data.next_url).replace(/access_token=[^&]*&?/, '') : null;
    }
  });
  props.setProperty('MOKA_SYNCED_AT', String(now));
  mokaRelease_(db);
  // Cocokkan pembayaran yang sudah mencatat nomor nota sebelum notanya tertarik.
  db.all('payments').forEach(function (p) { var n = p.moka_ref && byNo[p.moka_ref]; if (n && !n.payment_id) db.update('moka_notes', n, { payment_id: p.id }); });
  return { ok: true, added: added, seen: seen, orders: orders, settled: settled, cancelled: cancelled, updated: updated, at: now * 1000 };
}
// Order Moka yang sudah lunas tapi masih tertahan (aturan lama: menunggu file desain) dimasukkan ke antrian.
function mokaRelease_(db) {
  var n = 0, notes = {};
  db.all('moka_notes').forEach(function (x) { notes[x.payment_no] = x; });
  // Order Moka lama yang belum dicetak dan belum dilengkapi: hitung ulang dari nota (MAKLON DTF dalam meter) dan isi otomatis.
  db.filter('orders', function (o) { return o.source === 'Moka' && o.created_by === 'MOKA' && ['bayar', 'antrian'].indexOf(o.status) >= 0 && !o.file_ref && !o.file_key && notes[o.moka_ref]; }).forEach(function (o) {
    var note = notes[o.moka_ref], built = mokaItems_(JSON.parse(note.items || '[]'), db.all('skus'));
    if (!built.items.length) return;
    var meter = round2_(built.items.reduce(function (a, i) { return a + i.meter; }, 0));
    db.update('orders', o, { items: JSON.stringify(built.items), type: built.type, meter: meter, files: 1, film_m: meter, file_ref: mokaFileName_(note) });
  });
  // Order maklon Moka yang belum dicetak dengan meter lama (qty cm terbaca meter): hitung ulang (qty cm / 100).
  db.filter('orders', function (o) { return o.type === 'maklon' && mokaOpen_(o) && notes[o.moka_ref]; }).forEach(function (o) {
    var built = mokaItems_(JSON.parse(notes[o.moka_ref].items || '[]'), db.all('skus'));
    var meter = round2_(built.items.reduce(function (a, i) { return a + i.meter; }, 0));
    if (built.type === 'maklon' && meter > 0 && Math.abs(meter - o.meter) > 1e-9) mokaRecalc_(db, o, notes[o.moka_ref]);
  });
  db.filter('orders', function (o) { return o.source === 'Moka' && o.status === 'bayar'; }).forEach(function (o) { if (release_(db, o)) n++; });
  return n;
}
// Terjual SKU jasa dan barang jadi dari order: hari ini dan bulan berjalan (WITA), dalam satuan SKU. Sama dengan src/lib/sold.ts.
// MAKLON DTF dinotakan Moka dalam cm; order menyimpan meter, ditampilkan kembali dalam cm (1 m = 100 cm). DTF LOGO/A-D: pcs dari item order retail. Order ditolak tidak dihitung.
var SOLD_SVC_ = { 'SDP-DTF-MKL-CM': 'dtf', 'SDP-SUB-MKL-M': 'sub' };
function soldItems_(o) { try { var v = typeof o.items === 'string' ? JSON.parse(o.items || '[]') : o.items; return Array.isArray(v) ? v : []; } catch (e) { return []; } }
function soldOf_(orders, skus, today, dayOf) {
  var out = {};
  skus.forEach(function (k) {
    var svc = SOLD_SVC_[k.code], size = MOKA_SIZE_SKU_[k.code];
    if (!svc && !size) return;
    var f = k.unit === 'cm' ? 100 : 1, s = { today: 0, month: 0, todayN: 0, monthN: 0 };
    orders.forEach(function (o) {
      if (o.status === 'ditolak') return;
      var q = 0;
      if (svc) { if (o.service !== svc || o.type !== 'maklon') return; q = (Number(o.meter) || 0) * f; }
      else {
        if (o.service !== 'dtf' || o.type !== 'retail') return;
        soldItems_(o).forEach(function (i) { if (i.sku ? i.sku === k.code : i.name === size) q += Number(i.qty) || 0; });
        if (!q) return;
      }
      var d = dayOf(o.created_at);
      if (d.slice(0, 7) !== today.slice(0, 7)) return;
      s.month += q; s.monthN++;
      if (d === today) { s.today += q; s.todayN++; }
    });
    s.today = Math.round(s.today * 1000) / 1000; s.month = Math.round(s.month * 1000) / 1000;
    out[k.code] = s;
  });
  return out;
}
// Lepas tautan nota Moka dari pembayaran yang dihapus (sama dengan ON DELETE SET NULL di Postgres).
function mokaUnlink_(db) {
  var ids = {};
  db.all('payments').forEach(function (p) { ids[p.id] = true; });
  db.filter('moka_notes', function (n) { return n.payment_id && !ids[n.payment_id]; }).forEach(function (n) { db.update('moka_notes', n, { payment_id: null }); });
}
function mokaState_(db) {
  var props = PropertiesService.getScriptProperties(), since = Date.now() - 14 * 864e5;
  var used = {};
  db.all('payments').forEach(function (p) { if (p.moka_ref) used[p.moka_ref] = p.id; });
  var notes = db.filter('moka_notes', function (n) { return n.created_at >= since; }).map(function (n) {
    return { no: n.payment_no, outlet: n.outlet, at: n.created_at, customer: n.customer, total: n.total, dtf: n.dtf_total, items: JSON.parse(n.items || '[]'), refunded: !!n.refunded, paid: !!n.paid, matched: !!used[n.payment_no] };
  }).sort(function (a, b) { return b.at - a.at; });
  return { configured: !!(props.getProperty('MOKA_ACCESS_TOKEN') && props.getProperty('MOKA_OUTLET_IDS')), autoOrder: props.getProperty('MOKA_AUTO_ORDER') === '1', autoLunas: props.getProperty('MOKA_AUTO_LUNAS') === '1', synced: (Number(props.getProperty('MOKA_SYNCED_AT')) || 0) * 1000, notes: notes };
}
/** Dijalankan oleh pemicu waktu (lihat pasangSinkronMoka). */
function sinkronMoka() {
  var lock = LockService.getScriptLock(); lock.waitLock(25000);
  try { var r = mokaSync_(makeStore_()); SpreadsheetApp.flush(); console.log('Moka: ' + r.added + ' nota DTF baru dari ' + r.seen + ' transaksi, ' + r.orders + ' order dibuat, ' + r.settled + ' lunas, ' + r.cancelled + ' dibatalkan (refund), ' + r.updated + ' diperbarui.'); }
  finally { lock.releaseLock(); }
}
/** Jalankan sekali dari editor: menarik nota Moka setiap 15 menit. */
function pasangSinkronMoka() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'sinkronMoka') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('sinkronMoka').timeBased().everyMinutes(15).create();
  sinkronMoka();
}

// ---------- Pindahan dari DTF MANAGE PRO (aplikasi lama, Apps Script + Spreadsheet) ----------
// Tidak perlu API: SDPHUB membaca langsung spreadsheet DTF Pro (hanya baca, tidak menulis apa pun ke sana).
// - imporDtfPro(): riwayat order produksi + Loss Sales. Aman dijalankan berulang (kunci unik per ID DTF Pro).
// - pasangSinkronDtfPro(): tiap 5 menit menarik order baru dan perubahan order dari DTF Pro, sampai semua toko pindah
//   ke nota Moka. hentikanSinkronDtfPro() mematikannya. Selama masa peralihan DTF Pro pegangan utama (input, mulai cetak,
//   selesai, batal dilakukan di DTF Pro; SDPHUB menampilkan). DTFPRO_MASTER=0: status hanya maju dan pekerjaan di SDPHUB menang.
// Script properties: DTFPRO_SPREADSHEET_ID (ID file DTF Pro), DTFPRO_CUTOVER (opsional, contoh
// "Tigalapankaos BTP=2026-12-20, MAMU Gowa=2026-12-15": order toko itu yang diinput mulai tanggal tsb tidak ditarik lagi).
var DTFPRO_SHEETS_ = { orders: 'Data Base', requests: 'Customer Orders', loss: 'Loss Sales' };
var DTFPRO_STATUS_ = { 'Antri': 'antrian', 'Proses': 'produksi', 'Selesai': 'selesai', 'Dibatalkan': 'ditolak' };
var DTFPRO_RANK_ = { antrian: 1, produksi: 2, curing: 3, qc: 4, packing: 5, siap: 6, selesai: 7 };
function dtfproNum_(v) {
  var s = String(v == null ? '' : v).replace(/[^0-9,.-]/g, '');
  if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.'); // format Indonesia: 1.234,5
  var n = Number(s);
  return isFinite(n) ? n : 0;
}
// "2026-08-12 12:02:29" atau "12/08/2026 12:02:29" (WITA) -> milidetik. null bila kosong / tidak dikenal.
function dtfproTime_(v, cal) {
  var s = String(v == null ? '' : v).trim(), m;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s))) m = [m[1], m[2], m[3], m[4], m[5], m[6]];
  else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: (\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?)?$/.exec(s))) m = [m[3], m[2], m[1], m[4], m[5], m[6]];
  else return null;
  var p = function (x) { return ('0' + (x || 0)).slice(-2); };
  var t = Date.parse(m[0] + '-' + p(m[1]) + '-' + p(m[2]) + 'T' + p(m[3]) + ':' + p(m[4]) + ':' + p(m[5]) + 'Z');
  return isNaN(t) ? null : t - cal.offsetMin * 60000;
}
function dtfproDeadline_(v) {
  var s = String(v == null ? '' : v).trim().replace('T', ' ').slice(0, 16);
  return DEADLINE_RE.test(s) ? s : null;
}
function dtfproStore_(v) { return String(v || '').trim().replace(/^(CS|Leader|Admin)\s+/i, '').trim() || null; }
// Baris sheet (dengan judul di baris 1) -> objek per nama kolom. Nilai tampilan dipakai agar tanggal dan angka konsisten.
function dtfproRows_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh) return [];
  var values = sh.getDataRange().getDisplayValues(), heads = (values[0] || []).map(function (h) { return String(h).trim(); });
  var out = [];
  for (var i = 1; i < values.length; i++) {
    if (values[i].every(function (x) { return x === ''; })) continue;
    var o = {};
    heads.forEach(function (h, j) { if (h) o[h] = String(values[i][j] == null ? '' : values[i][j]).trim(); });
    out.push(o);
  }
  return out;
}
function dtfproCutover_(raw) {
  var out = {};
  String(raw || '').split(',').forEach(function (part) {
    var kv = part.split('='), store = dtfproStore_(kv[0]), day = String(kv[1] || '').trim();
    if (store && /^\d{4}-\d{2}-\d{2}$/.test(day)) out[store.toLowerCase()] = day;
  });
  return out;
}
// Item dan nilai order. DTF Pro tidak menyimpan harga, jadi nilai = estimasi dari harga SDPHUB (maklon per meter, retail per pcs).
function dtfproItems_(req, meter, type, s) {
  var list = [];
  try { list = JSON.parse(req && req['Detail Item JSON'] || '[]'); } catch (e) { list = []; }
  if (!Array.isArray(list)) list = [];
  var retail = list.filter(function (x) { return x && RETAIL[x.jenis] && Number(x.qty) > 0; });
  if (type === 'retail' && retail.length && retail.length === list.length) {
    return retail.map(function (x) {
      var n = Math.round(Number(x.qty)), d = RETAIL[x.jenis];
      return { name: x.jenis, qty: n, unit: 'pcs', price: d.p[n <= 11 ? 0 : n <= 36 ? 1 : 2], meter: round2_((Number(x.panjangCm) || d.l) * n / 100) };
    });
  }
  return [{ name: 'DTF maklon per meter', qty: meter, unit: 'meter', price: s.priceDtf || 0, meter: meter }];
}
// Satu baris "Data Base" DTF Pro -> isian order SDPHUB.
function dtfproOrder_(row, req, s, cal) {
  var id = row['ID Order'], meter = round2_(dtfproNum_(row['Panjang (m)']));
  var jenis = row['Jenis Pesanan'] || (req && req['Jenis Pesanan']) || '';
  var type = /retail|sticker/i.test(jenis) ? 'retail' : 'maklon';
  var status = DTFPRO_STATUS_[row['Status']] || 'antrian';
  var queued = dtfproTime_(row['Waktu Input'], cal);
  var requested = req ? dtfproTime_(req['Waktu Input'], cal) : null;
  var started = dtfproTime_(row['Jam Mulai'], cal), finished = dtfproTime_(row['Jam Selesai'], cal);
  var items = dtfproItems_(req, meter, type, s);
  var total = Math.round(items.reduce(function (a, i) { return a + i.price * i.qty; }, 0));
  var note = [req && req['Catatan Customer'], req && req['Catatan CS'], 'Dari DTF Pro ' + id + (row['ID Request Customer'] ? ' / ' + row['ID Request Customer'] : '') + (jenis ? ' · ' + jenis : '') + ' · nilai estimasi']
    .filter(function (x) { return x; }).join(' · ').slice(0, 500);
  return {
    order_no: id, type: type, service: 'dtf', customer_name: (row['Nama Pelanggan'] || (req && req['Nama Customer']) || 'Customer DTF Pro').slice(0, 150), wa: (req && req['No WhatsApp']) || '',
    source: 'DTF Pro', store: dtfproStore_(req && (req['Nama Toko'] || req['Diterima Oleh'])), items: JSON.stringify(items), meter: meter, total: total,
    file_ref: 'DTF Pro ' + id, deadline: req ? dtfproDeadline_(req['Deadline Customer']) : null, note: note, status: status, stage: 'dtf', priority: 0,
    issue: status === 'ditolak' ? (row['Alasan Pembatalan'] || 'Dibatalkan di DTF Pro').slice(0, 300) : null,
    created_by: 'DTFPRO', created_at: requested && queued && requested <= queued ? requested : (queued || requested || Date.now()),
    approved_at: queued, started_at: status === 'antrian' ? null : started, finished_at: status === 'selesai' ? (finished || started || queued) : null,
    handed_at: status === 'selesai' ? (finished || started || queued) : null, request_key: 'dtfpro:' + id, files: 1, film_m: meter
  };
}
// Order yang sama sudah masuk dari nota Moka (customer sama, meter sama, waktu berdekatan) -> jangan dihitung dua kali.
function dtfproMokaTwin_(mokaOrders, o) {
  var n = mokaNorm_(o.customer_name);
  return mokaOrders.filter(function (m) { return mokaNorm_(m.customer_name) === n && Math.abs((m.meter || 0) - o.meter) <= 0.05 && Math.abs(m.created_at - o.created_at) <= 36 * 3600000; })[0] || null;
}
// Order DTF Pro yang selesai cetak memotong PET film seperti tombol Selesai cetak di SDPHUB: dari roll yang terpasang di
// mesin DTF pada jam selesai order (riwayat loading), Produksi = area desain, Margin cetak = area print - area desain.
// Hanya order yang belum pernah dipotong dan roll yang masih bersisa. Sisa roll kurang: dipotong sampai roll habis.
// Berjalan di setiap sinkron DTF Pro, jadi order kemarin yang belum terpotong ikut dipotong (tanggal = jam selesai order).
function dtfproFilm_(db) {
  var r = { orders: 0, m: 0, short: [] };
  var loads = db.filter('film_loads', function (x) { return x.machine === 'dtf'; });
  if (!loads.length) return r;
  var first = Math.min.apply(null, loads.map(function (x) { return x.loaded_at; }));
  var cut = {};
  db.filter('stock_ledger', function (l) { return l.type === 'Produksi' || l.type === 'Margin cetak'; }).forEach(function (l) { cut[l.ref] = true; });
  var todo = db.filter('orders', function (o) { return o.source === 'DTF Pro' && o.service === 'dtf' && o.status !== 'ditolak' && o.finished_at && o.finished_at >= first && !cut[o.order_no]; });
  if (!todo.length) return r;
  todo.sort(function (a, b) { return a.finished_at - b.finished_at; });
  var s = numeric_(settings_(db)), ctx = { db: db, user: { code: 'DTFPRO' } };
  todo.forEach(function (o) {
    var load = loads.filter(function (x) { return x.loaded_at <= o.finished_at && (x.unloaded_at == null || x.unloaded_at > o.finished_at); }).pop();
    if (!load) return;
    var lot = db.find('lots', function (x) { return x.lot_code === load.lot_code; });
    if (!lot || lot.status !== 'tersedia' || !(lot.qty_left > 0)) return;
    var parts = orderFilmParts_(o, 0, 0, s), need = round3_(parts.reduce(function (a, p) { return a + p.qty; }, 0)), room = lot.qty_left, note = 'Selesai cetak di DTF Pro';
    if (!parts.length) return;
    if (need > room + 1e-9) {
      parts = parts.map(function (p) { var q = round3_(Math.min(p.qty, room)); room = round3_(room - q); return { label: p.label, qty: q }; }).filter(function (p) { return p.qty > 0; });
      note += ', roll habis (kurang ' + round3_(need - lot.qty_left) + ' m)';
      r.short.push(o.order_no);
    }
    var took = round3_(parts.reduce(function (a, p) { return a + p.qty; }, 0));
    consume_(ctx, lot, parts, o.order_no, note, null, o.finished_at);
    r.orders++; r.m = round3_(r.m + took);
  });
  return r;
}
function dtfproSync_(db, ss, opts) {
  opts = opts || {};
  var raw = settings_(db), s = numeric_(raw), cal = calendar_(raw);
  var cut = dtfproCutover_(opts.cutover);
  var reqs = {};
  dtfproRows_(ss, DTFPRO_SHEETS_.requests).forEach(function (r) { if (r['ID Request']) reqs[r['ID Request']] = r; });
  var have = {};
  db.all('orders').forEach(function (o) { if (o.request_key && o.request_key.indexOf('dtfpro:') === 0) have[o.request_key] = o; });
  var mokaOrders = db.filter('orders', function (o) { return o.source === 'Moka' && o.status !== 'ditolak'; });
  var stores = {}; // "TigalapanKaos BTP" dan "Tigalapankaos BTP" disatukan
  db.all('orders').forEach(function (o) { if (o.store && !stores[o.store.toLowerCase()]) stores[o.store.toLowerCase()] = o.store; });
  var fresh = [], done = [], r = { added: 0, updated: 0, skippedCutover: 0, skippedMoka: [], loss: 0, read: 0 };
  dtfproRows_(ss, DTFPRO_SHEETS_.orders).forEach(function (row) {
    if (!/^[A-Z]+-\d{6}-\d+$/.test(row['ID Order'] || '')) return;
    r.read++;
    var req = reqs[row['ID Request Customer']] || null, v = dtfproOrder_(row, req, s, cal), cur = have[v.request_key];
    if (v.store) v.store = stores[v.store.toLowerCase()] = stores[v.store.toLowerCase()] || v.store;
    if (!cur) {
      var day = cut[String(v.store || '').toLowerCase()];
      if (day && localDay_(v.approved_at || v.created_at, cal) >= day) { r.skippedCutover++; return; }
      var twin = dtfproMokaTwin_(mokaOrders, v);
      if (twin) { r.skippedMoka.push(v.order_no + ' = ' + twin.order_no); return; }
      var cu = mokaCustomer_(db, v.customer_name);
      if (cu) { v.customer_id = cu.id; v.customer_name = cu.name; if (!v.wa) v.wa = cu.wa || ''; }
      v.track_code = newResi_();
      fresh.push(v);
      return;
    }
    var patch = null;
    if (opts.master) {
      // DTF Pro pegangan utama: SDPHUB hanya menampilkan. Status, jam, panjang, dan deadline selalu mengikuti DTF Pro.
      ['status', 'started_at', 'finished_at', 'handed_at', 'approved_at', 'issue', 'meter', 'film_m', 'items', 'total', 'deadline', 'store', 'note'].forEach(function (k) {
        if ((cur[k] == null ? null : cur[k]) !== (v[k] == null ? null : v[k])) { patch = patch || {}; patch[k] = v[k] == null ? null : v[k]; }
      });
    } else {
      // Status hanya maju. Yang sudah dikerjakan lebih jauh di SDPHUB tidak ditimpa.
      var next = v.status, now = cur.status;
      if (next === 'ditolak') { if (now === 'antrian' && !cur.started_at) patch = { status: 'ditolak', issue: v.issue }; }
      else if (now !== 'ditolak' && (DTFPRO_RANK_[next] || 0) > (DTFPRO_RANK_[now] || 0)) {
        patch = { status: next, started_at: cur.started_at || v.started_at };
        if (next === 'selesai') { patch.finished_at = cur.finished_at || v.finished_at; patch.handed_at = cur.handed_at || v.handed_at; }
      }
      if (now === 'antrian' && !cur.started_at && (!patch || patch.status !== 'ditolak') && (cur.meter !== v.meter || cur.deadline !== v.deadline)) {
        patch = patch || {};
        patch.meter = v.meter; patch.film_m = v.meter; patch.items = v.items; patch.total = v.total; patch.deadline = v.deadline;
      }
    }
    if (patch) { db.update('orders', cur, patch); r.updated++; if (patch.status === 'selesai') done.push(cur); }
  });
  var added = db.insertMany('orders', fresh);
  r.added = added.length;
  // Order selesai ikut statistik tepat waktu / lead time (dibaca dari catatan 'pack').
  var packed = {};
  db.all('audit_log').forEach(function (a) { if (a.action === 'pack') packed[a.entity_id] = true; });
  done = done.concat(added.filter(function (o) { return o.status === 'selesai'; })).filter(function (o) { return !packed[String(o.id)] && o.handed_at; });
  db.insertMany('audit_log', done.map(function (o) { return { at: o.handed_at, user_id: null, action: 'pack', entity: 'order', entity_id: String(o.id), detail: '"Impor DTF Pro"' }; }));
  if (opts.loss) {
    var seen = {};
    db.all('logs').forEach(function (l) { if (l.type === 'Loss Sales') seen[l.order_no] = true; });
    var rows = dtfproRows_(ss, DTFPRO_SHEETS_.loss).filter(function (l) { return /^LOSS-/.test(l['ID Loss'] || '') && !seen[l['ID Loss']]; }).map(function (l) {
      // Alasan dibiarkan sama persis agar laporan bisa mengelompokkan; input ganda tidak dihitung (sama dengan 'Double input').
      var dobel = /doub?le|dobel|input ulang|diinput ulang/i.test(l['Catatan'] || '');
      return { order_no: l['ID Loss'], type: 'Loss Sales', reason: (dobel ? 'Double input' : l['Alasan Loss'] || 'Lainnya').slice(0, 300), value: Number(String(l['Potensi Rupiah'] || '').split(',')[0].replace(/[^0-9]/g, '')) || 0, counted: dobel ? 0 : 1, by_user: (l['Username'] || 'DTFPRO').slice(0, 40), at: dtfproTime_(l['Waktu Input'], cal) || Date.now() };
    });
    r.loss = db.insertMany('logs', rows).length;
  }
  r.film = dtfproFilm_(db);
  return r;
}
function dtfproMaster_() { return PropertiesService.getScriptProperties().getProperty('DTFPRO_MASTER') !== '0'; }
function dtfproBook_() {
  var id = PropertiesService.getScriptProperties().getProperty('DTFPRO_SPREADSHEET_ID');
  if (!id) throw new Error('Isi Script property DTFPRO_SPREADSHEET_ID dengan ID spreadsheet DTF Pro.');
  return SpreadsheetApp.openById(id);
}
function dtfproRun_(loss) {
  var lock = LockService.getScriptLock(); lock.waitLock(25000);
  try {
    var props = PropertiesService.getScriptProperties();
    var r = dtfproSync_(makeStore_(), dtfproBook_(), { loss: loss, cutover: props.getProperty('DTFPRO_CUTOVER'), master: dtfproMaster_() });
    SpreadsheetApp.flush();
    props.setProperty('DTFPRO_SYNCED_AT', String(Date.now()));
    console.log('DTF Pro: ' + r.read + ' order dibaca, ' + r.added + ' baru, ' + r.updated + ' diperbarui, ' + r.skippedCutover + ' dilewati (toko sudah pindah ke Moka), ' +
      r.skippedMoka.length + ' dilewati (sudah ada dari nota Moka)' + (r.skippedMoka.length ? ': ' + r.skippedMoka.join(', ') : '') + (loss ? ', ' + r.loss + ' Loss Sales baru' : '') +
      ', PET film terpotong ' + r.film.orders + ' order (' + r.film.m + ' m)' + (r.film.short.length ? ', roll habis di order ' + r.film.short.join(', ') : '') + '.');
    return r;
  } finally { lock.releaseLock(); }
}
/** Jalankan sekali dari editor: impor riwayat order + Loss Sales DTF Pro. Aman diulang (tidak dobel). */
function imporDtfPro() { return dtfproRun_(true); }
/** Dijalankan pemicu waktu: order baru dan perubahan status dari DTF Pro. */
function sinkronDtfPro() { return dtfproRun_(true); }
/** Jalankan sekali dari editor: sinkron DTF Pro setiap 5 menit. */
function pasangSinkronDtfPro() {
  hentikanSinkronDtfPro();
  ScriptApp.newTrigger('sinkronDtfPro').timeBased().everyMinutes(5).create();
  sinkronDtfPro();
}
/** Jalankan bila semua toko sudah memakai nota Moka. Data yang sudah diimpor tetap ada. */
function hentikanSinkronDtfPro() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'sinkronDtfPro') ScriptApp.deleteTrigger(t); });
}

// ---------- Dijalankan dari editor Apps Script ----------
function setup() {
  var ss = book_();
  Object.keys(SCHEMA).forEach(function (name) {
    var cols = columns_(name).map(function (c) { return c.n; });
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    sh.getRange(1, 1, sh.getMaxRows(), cols.length).setNumberFormat('@');
    sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  var db = makeStore_();
  SETTING_SEED.forEach(function (s) { if (!db.find('settings', function (x) { return x.key === s[0]; })) db.insert('settings', { key: s[0], value: s[1] }); });
  SKU_SEED.forEach(function (k) { if (!db.find('skus', function (x) { return x.code === k[0]; })) db.insert('skus', { code: k[0], name: k[1], svc: k[2], unit: k[3], stock: 0, min_stock: 0, use_per_m: null, machine: k[4], kind: 'rm' }); });
  db.all('skus').forEach(function (k) { if (!k.kind) db.update('skus', k, { kind: 'rm' }); });
  // Titik pengajuan awal tinta dan powder DTF (botol / pack). Nilai yang sudah diatur tidak ditimpa.
  db.all('skus').forEach(function (k) { if (k.reorder_pcs == null && REORDER_SEED_[k.code] != null) db.update('skus', k, { reorder_pcs: REORDER_SEED_[k.code] }); });
  reorderV2_(db);
  SKU_FG_SEED.forEach(function (k) { if (!db.find('skus', function (x) { return x.code === k[0]; })) db.insert('skus', { code: k[0], name: k[1], svc: k[2], unit: k[3], stock: 0, min_stock: 0, use_per_m: null, machine: k[4], kind: k[5] }); });
  db.all('skus').forEach(function (k) { if (k.code === 'SDP-DTF-MKL-CM' && k.unit !== 'cm') db.update('skus', k, { unit: 'cm' }); }); // Moka dan SDPHUB sama-sama mencatat dalam cm (1 m = 100 cm)
  db.all('skus').forEach(function (k) { if (k.pack_qty == null && PACK_SEED_[k.code]) db.update('skus', k, { pack_qty: PACK_SEED_[k.code] }); });
  if (db.find('skus', function (x) { return x.code === CC_SEED.sku_code; }) && !db.find('cc_baselines', function (x) { return x.sku_code === CC_SEED.sku_code; })) db.insert('cc_baselines', Object.assign({ updated_at: Date.now() }, CC_SEED));
  if (!db.all('bins').length) BIN_SEED.forEach(function (c) { db.insert('bins', { code: c, note: 'Rak A1', created_at: Date.now() }); });
  var freed = mokaRelease_(db);
  if (freed) console.log(freed + ' order Moka yang sudah lunas dimasukkan ke antrian cetak.');
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('FOLDER_ID')) props.setProperty('FOLDER_ID', DriveApp.createFolder('SDP Print Hub - File').getId());
  console.log('Setup selesai.');
}
// Safety stock baru (12-12) dipasang sekali: menimpa titik pengajuan lama tinta, powder, PET film, dan bahan sublim. Kain sublim yang belum diatur: 100 m.
// Setelah itu angka bisa diubah lagi di Master SKU dan tidak ditimpa setup() berikutnya.
function reorderV2_(db) {
  if (db.find('settings', function (x) { return x.key === 'reorder_v2'; })) return;
  var fabrics = mainCodes_(db, 'cal');
  db.all('skus').forEach(function (k) {
    if (REORDER_SEED_[k.code] != null) db.update('skus', k, { reorder_pcs: REORDER_SEED_[k.code] });
    else if (fabrics.indexOf(k.code) >= 0 && k.unit === 'meter' && !(k.reorder_pcs > 0)) db.update('skus', k, { reorder_pcs: FABRIC_REORDER_M_ });
  });
  db.insert('settings', { key: 'reorder_v2', value: '1' });
  console.log('Safety stock baru dipasang: tinta putih DTF 5 botol, tinta lain 2 botol, powder 1, PET film 500 m, kertas sublim 200 m, kertas pelindung 100 m, kain 100 m.');
}
/** Isi Script Properties MASTER_KODE dan MASTER_PASSWORD, jalankan sekali. Password dihapus dari properti setelah dipakai. */
function buatMaster() {
  var props = PropertiesService.getScriptProperties(), code = props.getProperty('MASTER_KODE'), pass = props.getProperty('MASTER_PASSWORD');
  if (!code || !pass) throw new Error('Isi Script Properties MASTER_KODE dan MASTER_PASSWORD dahulu.');
  if (!/^[A-Za-z0-9._-]{3,32}$/.test(code)) throw new Error('MASTER_KODE 3 sampai 32 huruf atau angka.');
  var problem = passwordProblem_(pass);
  if (problem) throw new Error(problem);
  var db = makeStore_();
  if (db.find('users', function (u) { return u.role === 'master'; })) throw new Error('Master sudah ada.');
  addUser_(db, code.toUpperCase(), 'Admin Sistem', 'master', null, pass, 0);
  props.deleteProperty('MASTER_PASSWORD');
  console.log('Master ' + code.toUpperCase() + ' dibuat.');
}

// ---------- Pindah ke Supabase ----------
function sqlValue_(v) { return v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'"; }
/** SQL berisi seluruh data. Jalankan di Supabase SQL Editor SETELAH migrations 0001 dan 0002, pada database kosong. */
function buatSqlSupabase_() {
  var db = makeStore_(), lines = ['BEGIN;'];
  ['users', 'settings', 'role_access', 'customers', 'orders', 'payments', 'skus', 'bins', 'lots', 'film_loads', 'supply_loads', 'stock_ledger', 'qc_reports', 'shift_reports', 'logs', 'files', 'audit_log', 'cc_baselines', 'cycle_counts', 'cycle_lines', 'moka_notes', 'kpi_notes', 'maintenance', 'bookings'].forEach(function (name) {
    var cols = columns_(name).map(function (c) { return c.n; }).filter(function (n) { return n !== 'drive_id'; });
    var key = name === 'settings' ? 'key' : name === 'skus' || name === 'bins' ? 'code' : name === 'cc_baselines' ? 'sku_code' : null; // settings, skus, bin Rak A1, dan baseline PET film awal sudah diisi migrasi 0002, 0010, 0011
    db.all(name).forEach(function (r) {
      var sql = 'INSERT INTO ' + name + ' (' + cols.join(', ') + ') VALUES (' + cols.map(function (c) { return sqlValue_(name === 'settings' && c === 'value' && r[c] === null ? '' : r[c]); }).join(', ') + ')';
      if (key) sql += ' ON CONFLICT (' + key + ') DO UPDATE SET ' + cols.filter(function (c) { return c !== key; }).map(function (c) { return c + ' = excluded.' + c; }).join(', ');
      lines.push(sql + ';');
    });
  });
  ['users', 'customers', 'orders', 'payments', 'lots', 'film_loads', 'supply_loads', 'stock_ledger', 'qc_reports', 'shift_reports', 'logs', 'audit_log', 'cycle_counts', 'cycle_lines', 'moka_notes', 'kpi_notes', 'maintenance', 'bookings'].forEach(function (name) {
    lines.push("SELECT setval(pg_get_serial_sequence('" + name + "', 'id'), (SELECT COALESCE(MAX(id), 0) + 1 FROM " + name + '), false);');
  });
  lines.push('UPDATE bootstrap SET used_at = ' + Date.now() + ' WHERE id = 1;', 'COMMIT;');
  return lines.join('\n') + '\n';
}
function eksporSupabase() {
  var folder = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER_ID'));
  var file = folder.createFile(Utilities.newBlob(buatSqlSupabase_(), 'text/plain', 'ekspor-supabase-' + new Date().toISOString().slice(0, 10) + '.sql'));
  console.log('Berkas dibuat di folder Drive: ' + file.getName() + ' (berisi data pelanggan dan hash password, jangan dibagikan)');
}
