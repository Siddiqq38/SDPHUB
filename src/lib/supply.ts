// Bahan habis pakai mesin yang dipasang per botol / pack / roll: tinta dan powder DTF, tinta sublim, kertas sublim roll,
// dan kertas pelindung press. Dilacak seperti roll PET film, dengan titik pengajuan dalam jumlah kemasan.
// Versi Apps Script-nya di apps-script/Code.gs harus sama.
import { PACKAGE_SKUS, isMaterial, type Sku } from './materials.ts';

/** Titik pengajuan awal (botol / pack / roll): tinta putih DTF 3, lainnya 1. */
export const REORDER_SEED: Record<string, number> = {
  'SDP-DTF-INK-WH': 3, 'SDP-DTF-INK-CY': 1, 'SDP-DTF-INK-MG': 1, 'SDP-DTF-INK-YL': 1, 'SDP-DTF-INK-BK': 1, 'SDP-DTF-PWD-01': 1,
  'SDP-SUB-INK-CY': 1, 'SDP-SUB-INK-MG': 1, 'SDP-SUB-INK-YL': 1, 'SDP-SUB-INK-BK': 1, 'SDP-SUB-PPR-01': 1, 'SDP-SUB-TSU-01': 1,
};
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
