// Bahan habis pakai mesin yang dipasang per botol / pack / roll: tinta dan powder DTF, tinta sublim, kertas sublim roll,
// dan kertas pelindung press. Dilacak seperti roll PET film, dengan titik pengajuan dalam jumlah kemasan.
// Versi Apps Script-nya di apps-script/Code.gs harus sama.
import { PACKAGE_SKUS, isMaterial, type Sku } from './materials.ts';

/**
 * Titik pengajuan (safety stock), 12-12: tinta putih DTF 5 botol, tinta lain 2 botol, powder 1 drum / pack, PET film 5 roll (500 m).
 * Sublim (perkiraan, belum berjalan): tinta 2 botol, kertas sublim 200 m (2 roll 100 m), kertas pelindung 100 m, kain 100 m per jenis.
 */
export const REORDER_SEED: Record<string, number> = {
  'SDP-DTF-INK-WH': 5, 'SDP-DTF-INK-CY': 2, 'SDP-DTF-INK-MG': 2, 'SDP-DTF-INK-YL': 2, 'SDP-DTF-INK-BK': 2, 'SDP-DTF-PWD-01': 1, 'SDP-DTF-FLM-60': 500,
  'SDP-SUB-INK-CY': 2, 'SDP-SUB-INK-MG': 2, 'SDP-SUB-INK-YL': 2, 'SDP-SUB-INK-BK': 2, 'SDP-SUB-PPR-01': 200, 'SDP-SUB-TSU-01': 100,
};
export const FABRIC_REORDER_M = 100;
/** Koreksi stok (bukan pemakaian): tidak dihitung sebagai terpakai. */
export const SELISIH_TYPES = ['Cycle Count', 'Opname', 'Adjustment'];
const MACHINES = ['dtf', 'subp', 'cal'];
const COLORS = ['CY', 'MG', 'YL', 'BK', 'WH'];
/** Nama tempat pasang untuk kartu stok. */
export const MACHINE_PLACE: Record<string, string> = { dtf: 'Mesin DTF', subp: 'Printer Sublim', cal: 'Mesin Press' };

/**
 * Dipasang di mesin per kemasan: tinta (ml) dan powder (gram) di semua mesin, kertas pelindung press,
 * dan kertas sublim roll di printer sublim. PET film punya alurnya sendiri (film_loads); kain tidak dipasang.
 */
export const isSupply = (k: Sku) => isMaterial(k) && MACHINES.includes(k.machine)
  && (k.unit === 'ml' || k.unit === 'gram' || PACKAGE_SKUS.includes(k.code) || (k.machine === 'subp' && k.unit === 'meter'));

/** Urutan tampil: per mesin (DTF, printer sublim, press); di dalamnya tinta C, M, Y, K, W, tinta lain, lalu bahan lain. */
export function supplyRank(code: string, unit: string, machine: string) {
  const i = COLORS.findIndex((c) => code.endsWith('-' + c));
  return Math.max(0, MACHINES.indexOf(machine)) * 100 + (unit === 'ml' ? (i < 0 ? COLORS.length : i) : 10);
}

/**
 * Status stok per jumlah kemasan yang belum habis (rak, menunggu put away, dan terpasang).
 * null bila SKU tidak memakai titik pengajuan.
 */
export function reorderStatus(packs: number, reorder: number | null | undefined): 'aman' | 'ajukan' | 'kosong' | null {
  if (reorder == null || !(reorder > 0)) return null;
  return packs <= 0 ? 'kosong' : packs <= reorder ? 'ajukan' : 'aman';
}

/** Jenis kartu stok untuk tinta / powder yang terpotong otomatis mengikuti PET film. */
export const AUTO_USE = 'Pakai per m film';
/** Jenis kartu stok pemakaian otomatis per mesin: DTF per m PET film, printer sublim per m kertas, press per m order. */
export const AUTO_USE_BY: Record<string, string> = { dtf: AUTO_USE, subp: 'Pakai per m kertas', cal: 'Pakai per m press' };
/** Media yang dihitung per meter di tiap mesin. */
export const MEDIA: Record<string, string> = { dtf: 'PET film', subp: 'kertas sublim', cal: 'press' };
/** Potongan PET film yang tidak dicetak (tanpa tinta). */
export const NO_INK = 'Margin akhir roll';
/** Rekomendasi awal pakai per meter PET film 60 cm (cakupan ±65%): putih 12 ml, CMY 3 ml, K 2,5 ml, powder 35 g. */
export const PER_M_HINT: Record<string, number> = {
  'SDP-DTF-INK-WH': 12, 'SDP-DTF-INK-CY': 3, 'SDP-DTF-INK-MG': 3, 'SDP-DTF-INK-YL': 3, 'SDP-DTF-INK-BK': 2.5, 'SDP-DTF-PWD-01': 35,
  // Sublim: tinta per meter kertas (±1,6 m lebar, cakupan sedang), kertas pelindung 1 m per meter press. Perkiraan awal, kalibrasi dari botol habis.
  'SDP-SUB-INK-CY': 4, 'SDP-SUB-INK-MG': 4, 'SDP-SUB-INK-YL': 4, 'SDP-SUB-INK-BK': 4, 'SDP-SUB-TSU-01': 1,
};
/** Pemakaian aktual satu botol yang habis: isi awal per meter PET film yang tercetak selama terpasang. */
export const actualPerM = (initial: number, meters: number) => (meters > 0 ? Math.round((initial / meters) * 100) / 100 : null);

export type BaseLoad = { lot_code: string; batch: string | null; qty_initial: number; loaded_at: number; result: string | null };
/**
 * Baseline otomatis dari loading berurutan SKU yang sama (urut waktu pasang): isi botol / pack sebelumnya habis untuk
 * sekian cm hasil cetak (order selesai cetak) di antara dua loading. Gabungan 3 loading terakhir yang ada cetaknya.
 */
export function inkBaselines(loads: BaseLoad[], printed: { at: number; cm: number }[]) {
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const list: { lot: string; batch: string | null; qty: number; cm: number; perCm: number | null; from: number; to: number }[] = [];
  for (let i = 0; i + 1 < loads.length; i++) {
    const a = loads[i], b = loads[i + 1];
    if (a.result !== 'habis' || !(a.qty_initial > 0)) continue;
    const cm = Math.round(printed.filter((p) => p.at >= a.loaded_at && p.at < b.loaded_at).reduce((s, p) => s + p.cm, 0) * 10) / 10;
    list.push({ lot: a.lot_code, batch: a.batch, qty: a.qty_initial, cm, perCm: cm > 0 ? Math.round((a.qty_initial / cm) * 10000) / 10000 : null, from: a.loaded_at, to: b.loaded_at });
  }
  list.reverse();
  const use = list.filter((x) => x.cm > 0).slice(0, 3);
  const q = use.reduce((s, x) => s + x.qty, 0), c = use.reduce((s, x) => s + x.cm, 0);
  const perCm = c > 0 ? Math.round((q / c) * 10000) / 10000 : null;
  return { list: list.slice(0, 5), n: use.length, qty: r3(q), cm: Math.round(c * 10) / 10, perCm, perM: perCm == null ? null : r3(perCm * 100) };
}
