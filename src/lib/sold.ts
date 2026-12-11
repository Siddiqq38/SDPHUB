// Terjual SKU jasa dan barang jadi dari order: hari ini dan bulan berjalan (WITA), dalam satuan SKU. Sama dengan soldOf_ di Code.gs.
// MAKLON DTF dinotakan Moka dalam cm; order menyimpan meter, ditampilkan kembali dalam cm (1 m = 100 cm). DTF LOGO/A-D: pcs dari item order retail. Order ditolak tidak dihitung.
export const SOLD_SVC: Record<string, string> = { 'SDP-DTF-MKL-CM': 'dtf', 'SDP-SUB-MKL-M': 'sub' };
/** SKU barang jadi DTF per ukuran retail (nama ukuran sama dengan RETAIL). */
export const SIZE_SKU: Record<string, string> = { 'SDP-DTF-FG-LOGO': 'DTF Logo', 'SDP-DTF-FG-A': 'DTF A', 'SDP-DTF-FG-B': 'DTF B', 'SDP-DTF-FG-C': 'DTF C', 'SDP-DTF-FG-D': 'DTF D' };
type Sold = { today: number; month: number; todayN: number; monthN: number };
type Item = { name?: string; qty?: number; sku?: string };
const itemsOf = (o: { items?: unknown }): Item[] => {
  try { const v = typeof o.items === 'string' ? JSON.parse(o.items || '[]') : o.items; return Array.isArray(v) ? v : []; } catch { return []; }
};
export function soldOf(
  orders: { service: string; type: string; meter: number; status: string; created_at: number; items?: unknown }[],
  skus: { code: string; unit: string }[],
  today: string,
  dayOf: (ms: number) => string,
): Record<string, Sold> {
  const out: Record<string, Sold> = {};
  for (const k of skus) {
    const svc = SOLD_SVC[k.code], size = SIZE_SKU[k.code];
    if (!svc && !size) continue;
    const f = k.unit === 'cm' ? 100 : 1, s: Sold = { today: 0, month: 0, todayN: 0, monthN: 0 };
    for (const o of orders) {
      if (o.status === 'ditolak') continue;
      let q = 0;
      if (svc) {
        if (o.service !== svc || o.type !== 'maklon') continue;
        q = (Number(o.meter) || 0) * f;
      } else {
        if (o.service !== 'dtf' || o.type !== 'retail') continue;
        for (const i of itemsOf(o)) if (i.sku ? i.sku === k.code : i.name === size) q += Number(i.qty) || 0;
        if (!q) continue;
      }
      const d = dayOf(o.created_at);
      if (d.slice(0, 7) !== today.slice(0, 7)) continue;
      s.month += q; s.monthN++;
      if (d === today) { s.today += q; s.todayN++; }
    }
    s.today = Math.round(s.today * 1000) / 1000; s.month = Math.round(s.month * 1000) / 1000;
    out[k.code] = s;
  }
  return out;
}
