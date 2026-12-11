// Tiruan API Moka untuk uji: token 'uji-moka' berlaku; 'kedaluwarsa' memicu 401 lalu perpanjangan token (refresh 'segarkan').
// Dipakai harness Apps Script (UrlFetchApp) dan, sebagai server HTTP, oleh server Supabase (MOKA_API_URL).
import { createServer } from 'node:http';

export function mokaReply(url, auth, form) {
  if (url.endsWith('/oauth/token')) return form?.refresh_token === 'segarkan' ? [200, { access_token: 'uji-moka', refresh_token: 'segarkan-2' }] : [401, {}];
  // 'uji-moka-2': putaran kedua. Nota 003 direfund, nota 002 qty diubah, nota 004/005 baru (item "(int)" tanpa SKU, ukuran tidak dikenal, bahan baku).
  const round2 = auth === 'Bearer uji-moka-2';
  if (auth !== 'Bearer uji-moka' && !round2) return [401, { meta: { code: 401 } }];
  if (/\/v1\/outlets\/\d+$/.test(url)) return [200, { data: { name: 'OUTLET UJI' } }];
  const line = (item_name, category_name, quantity, net_sales, sku = '') => ({ item_name, category_name, quantity, net_sales, refunded_quantity: 0, sku });
  const at = new Date().toISOString();
  const page2 = url.includes('halaman=2');
  const payments = page2
    ? [
        { payment_no: 'INVUJI002', outlet_id: 1, created_at: at, customer_name: 'TK-0001 Toko', total_collected: round2 ? 70000 : 50000, payment_type: 'invoice', invoice_payment_records: [], is_refunded: false, checkouts: [line('DTF A', 'DTF FINISH GOOD', round2 ? 7 : 5, round2 ? 70000 : 50000, 'SDP-DTF-FG-A')] },
        { payment_no: 'INVUJI003', outlet_id: 1, created_at: at, customer_name: 'Pelanggan Baru Moka', total_collected: 34500, payment_type: 'invoice', invoice_payment_records: [{ amount_received: 34500 }], is_refunded: round2, checkouts: [line('MAKLON DTF', 'MAKLON DTF', 1.5, 34500)] },
        ...(round2 ? [
          { payment_no: 'INVUJI004', outlet_id: 1, created_at: at, customer_name: 'TK-0001 Toko', total_collected: 50000, payment_type: 'cash', is_refunded: false,
            checkouts: [line('DTF A (int)', 'STICKER', 3, 21000), line('DTF HURUF (int)', 'STICKER', 2, 14000), line('TINTA DTF BLACK', 'DTF RAW MATERIAL', 1, 15000, 'SDP-DTF-INK-BK')] },
          { payment_no: 'INVUJI006', outlet_id: 1, created_at: at, customer_name: 'Walk in', total_collected: 34500, payment_type: 'cash', is_refunded: false, checkouts: [line('MAKLON DTF', 'DTF JASA', 150, 34500, 'SDP-DTF-MKL-CM')] }, // satuan Moka diganti cm (Rp230/cm)
          { payment_no: 'INVUJI005', outlet_id: 1, created_at: at, customer_name: 'Walk in', total_collected: 30000, payment_type: 'cash', is_refunded: false, checkouts: [line('DTF CUSTOM (int)', 'STICKER CUSTOM', 1, 30000)] },
        ] : []),
      ]
    : [
        { payment_no: 'INVUJI001', outlet_id: 1, created_at: at, customer_name: 'MK01 Uji', total_collected: 75000, payment_type: 'cash', is_refunded: false, checkouts: [line('MAKLON DTF', 'DTF JASA', 2, 46000, 'SDP-DTF-MKL-CM'), line('KAOS HITAM L', 'COMBED 24S', 1, 29000)] },
        { payment_no: 'INVUJIKAOS', outlet_id: 1, created_at: at, customer_name: 'Walk in', total_collected: 45000, payment_type: 'cash', is_refunded: false, checkouts: [line('KAOS PUTIH M', 'COMBED 24S', 1, 45000), line('DEFECT DTF', 'REJECT', 1, 30000)] },
      ];
  return [200, { data: { payments, completed: page2, next_url: page2 ? '' : url + '&halaman=2&access_token=rahasia' } }];
}

if (process.argv[1]?.endsWith('moka-fixture.mjs')) {
  const PORT = Number(process.env.PORT ?? 8799);
  createServer((req, res) => {
    const [code, body] = mokaReply('http://127.0.0.1:' + PORT + req.url, req.headers.authorization ?? '', null);
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  }).listen(PORT, () => console.log('Tiruan Moka siap di http://127.0.0.1:' + PORT));
}
