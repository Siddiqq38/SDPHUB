// Tinta dan powder DTF: dilacak per botol / pack seperti roll PET film, dengan titik pengajuan dalam jumlah kemasan.
// Versi Apps Script-nya di apps-script/Code.gs harus sama.
import { isMaterial, type Sku } from './materials.ts';

/** Titik pengajuan awal (botol / pack): tinta putih 3, CMYK 1, powder 1. */
export const REORDER_SEED: Record<string, number> = {
  'SDP-DTF-INK-WH': 3, 'SDP-DTF-INK-CY': 1, 'SDP-DTF-INK-MG': 1, 'SDP-DTF-INK-YL': 1, 'SDP-DTF-INK-BK': 1, 'SDP-DTF-PWD-01': 1,
};
const ORDER = ['CY', 'MG', 'YL', 'BK', 'WH'];

/** Bahan habis pakai mesin DTF yang dipasang per botol / pack: tinta (ml) dan powder (gram). */
export const isSupply = (k: Sku) => isMaterial(k) && k.machine === 'dtf' && (k.unit === 'ml' || k.unit === 'gram');

/** Urutan tampil: C, M, Y, K, W, lalu powder dan lainnya. */
export function supplyRank(code: string, unit: string) {
  const i = ORDER.findIndex((c) => code.endsWith('-' + c));
  return unit === 'ml' ? (i < 0 ? ORDER.length : i) : 10;
}

/**
 * Status stok per jumlah botol / pack yang belum habis (rak, menunggu put away, dan terpasang).
 * null bila SKU tidak memakai titik pengajuan.
 */
export function reorderStatus(packs: number, reorder: number | null | undefined): 'aman' | 'ajukan' | 'kosong' | null {
  if (reorder == null || !(reorder > 0)) return null;
  return packs <= 0 ? 'kosong' : packs <= reorder ? 'ajukan' : 'aman';
}
