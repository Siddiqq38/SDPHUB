// Cycle Count bahan baku: sisa dihitung dari berat timbangan memakai baseline per SKU.
// Versi Apps Script-nya (cycleQty_, cycleNeedsNote_) di apps-script/Code.gs harus sama.

/** Baseline: berat wadah/selongsong kosong, dan berat isi acuan (ref_g gram untuk ref_qty satuan SKU). */
export interface Baseline { method: 'timbang' | 'hitung'; tare_g: number | null; ref_qty: number | null; ref_g: number | null }

/** Selisih di atas persen ini (dari stok sistem) wajib diberi keterangan. */
export const CC_TOLERANCE_PCT = 2;

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Sisa dari berat kotor. Contoh PET film: selongsong 1.000 g, 1.000 g per 10 m.
 * Roll ditimbang 8.000 g: (8.000 - 1.000) / 1.000 x 10 = 70 m.
 * Mengembalikan null bila berat di bawah berat wadah (salah timbang atau baseline salah).
 */
export function qtyFromWeight(b: Baseline, grossG: number): number | null {
  if (!b.ref_g || !b.ref_qty) return null;
  const net = grossG - (b.tare_g ?? 0);
  if (net < -1e-9) return null;
  return Math.max(0, round3((net / b.ref_g) * b.ref_qty));
}

/** Keterangan wajib bila selisih lebih dari toleransi, atau ada barang pada roll yang tercatat kosong. */
export function needsNote(system: number, counted: number): boolean {
  const diff = Math.abs(counted - system);
  if (diff < 1e-9) return false;
  if (system <= 0) return true;
  return (diff / system) * 100 > CC_TOLERANCE_PCT + 1e-9;
}
