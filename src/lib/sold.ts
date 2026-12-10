// Terjual SKU jasa (tanpa stok) dari order: hari ini dan bulan berjalan (WITA), dalam satuan SKU.
// MAKLON DTF dijual Moka per meter, di SDPHUB ditampilkan dalam cm (1 m = 100 cm). Order ditolak tidak dihitung.
export const SOLD_SVC: Record<string, string> = { 'SDP-DTF-MKL-CM': 'dtf', 'SDP-SUB-MKL-M': 'sub' };
type Sold = { today: number; month: number; todayN: number; monthN: number };
export function soldOf(
  orders: { service: string; type: string; meter: number; status: string; created_at: number }[],
  skus: { code: string; unit: string }[],
  today: string,
  dayOf: (ms: number) => string,
): Record<string, Sold> {
  const out: Record<string, Sold> = {};
  for (const k of skus) {
    const svc = SOLD_SVC[k.code];
    if (!svc) continue;
    const f = k.unit === 'cm' ? 100 : 1, s: Sold = { today: 0, month: 0, todayN: 0, monthN: 0 };
    for (const o of orders) {
      if (o.service !== svc || o.type !== 'maklon' || o.status === 'ditolak') continue;
      const d = dayOf(o.created_at);
      if (d.slice(0, 7) !== today.slice(0, 7)) continue;
      const q = (Number(o.meter) || 0) * f;
      s.month += q; s.monthN++;
      if (d === today) { s.today += q; s.todayN++; }
    }
    s.today = Math.round(s.today * 1000) / 1000; s.month = Math.round(s.month * 1000) / 1000;
    out[k.code] = s;
  }
  return out;
}
