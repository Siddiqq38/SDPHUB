// Alur PET film DTF: GR (batch + nomor roll), put away, loading ke mesin, lalu printing.
// Semua pemakaian dipotong dari roll yang terpasang dan dikelompokkan untuk laporan per batch:
// Yield (area desain yang ditagihkan), Internal usage, Reject, dan Selisih.
// Versi Apps Script-nya di apps-script/Code.gs (bagian "PET film") harus sama.

/** Kegiatan harian di mesin. cm bawaan diambil dari Pengaturan; operator boleh mengisi aktual. */
export const FILM_ACTIVITY = {
  nozzle: { label: 'Cek nozzle', setting: 'filmNozzleCm' },
  qc: { label: 'Test print QC', setting: 'filmQcCm' },
  newfilm: { label: 'Test PET film baru', setting: 'filmNewCm' },
  testprint: { label: 'Test print', setting: null },
  reject: { label: 'Reject', setting: null },
} as const;
export type FilmActivity = keyof typeof FILM_ACTIVITY;
export const END_MARGIN = 'Margin akhir roll';
export const PRINT_MARGIN = 'Margin cetak';

/** Jenis kartu stok per kelompok laporan. Produksi = yield (area desain). */
export const FILM_GROUPS: Record<'yield' | 'internal' | 'reject' | 'selisih', string[]> = {
  yield: ['Produksi'],
  internal: ['Cek nozzle', 'Test print QC', 'Test PET film baru', END_MARGIN, PRINT_MARGIN, 'Test print', 'Test maintenance'],
  reject: ['Reject', 'Refund', 'Waste'],
  selisih: ['Habis', 'Opname', 'Cycle Count', 'Adjustment'],
};
export const groupOf = (type: string) => (Object.keys(FILM_GROUPS) as (keyof typeof FILM_GROUPS)[]).find((g) => FILM_GROUPS[g].includes(type)) ?? null;

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Potongan film saat order DTF selesai cetak: area desain menjadi Produksi (yield) dan kelebihan area print menjadi Margin cetak.
 * Yang sudah tercatat lewat test print (hasilnya yield) untuk order ini tidak dipotong lagi.
 * Cetak ulang setelah reject QC: meter reject + margin satu file.
 */
export function orderFilmParts(
  o: { meter: number; film_m: number | null; rework_m: number | null },
  done: { yield: number; margin: number },
  reworkFilm: (m: number) => number,
) {
  let y: number, m: number;
  if (o.rework_m) {
    y = o.rework_m;
    m = Math.max(0, reworkFilm(o.rework_m) - o.rework_m);
  } else {
    const film = o.film_m ?? o.meter;
    y = Math.max(0, o.meter - done.yield);
    m = Math.max(0, film - o.meter - done.margin);
  }
  return [{ label: 'Produksi', qty: round3(y) }, { label: PRINT_MARGIN, qty: round3(m) }].filter((p) => p.qty > 0);
}

export interface FilmLot { lot_code: string; sku_code: string; batch: string; qty_initial: number; qty_left: number; bin: string | null; status: string; supplier: string; received_at: number }
export interface FilmEntry { lot_code: string | null; type: string; qty: number; at: number }

/** Laporan per roll dan per batch. Semua angka dalam meter. */
export function filmReport(lots: FilmLot[], ledger: FilmEntry[], loaded: string[]) {
  const zero = () => ({ yield: 0, internal: 0, reject: 0, selisih: 0 });
  const byType: Record<string, Record<string, number>> = {};
  const rolls = lots.map((l) => {
    const sum = zero();
    const types: Record<string, number> = {};
    for (const e of ledger) {
      if (e.lot_code !== l.lot_code) continue;
      const g = groupOf(e.type);
      if (!g) continue;
      sum[g] += -e.qty; // pemakaian bernilai negatif; pindahan Produksi bernilai positif ikut mengurangi
      types[e.type] = (types[e.type] ?? 0) - e.qty;
    }
    for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] = round3(sum[k]);
    for (const k of Object.keys(types)) types[k] = round3(types[k]);
    byType[l.lot_code] = types;
    const used = round3(sum.yield + sum.internal + sum.reject + sum.selisih);
    return {
      lot: l.lot_code, sku: l.sku_code, batch: l.batch, initial: l.qty_initial, left: l.qty_left, used, ...sum, types,
      yieldPct: used > 0 ? Math.round((sum.yield / used) * 1000) / 10 : null,
      place: loaded.includes(l.lot_code) ? 'Mesin DTF' : l.status === 'habis' ? 'Habis' : l.bin ?? 'Menunggu put away',
      status: loaded.includes(l.lot_code) ? 'running' : l.status, supplier: l.supplier, received: l.received_at,
    };
  });
  const batches: any[] = [];
  for (const r of rolls) {
    let b = batches.find((x) => x.batch === r.batch && x.sku === r.sku);
    if (!b) batches.push((b = { batch: r.batch, sku: r.sku, rolls: 0, running: false, initial: 0, left: 0, used: 0, ...zero(), types: {} as Record<string, number>, received: r.received, supplier: r.supplier }));
    b.rolls++;
    b.running ||= r.status === 'running';
    for (const k of ['initial', 'left', 'used', 'yield', 'internal', 'reject', 'selisih'] as const) b[k] = round3(b[k] + r[k]);
    for (const [t, q] of Object.entries(r.types)) b.types[t] = round3((b.types[t] ?? 0) + q);
    b.received = Math.min(b.received, r.received);
  }
  for (const b of batches) b.yieldPct = b.used > 0 ? Math.round((b.yield / b.used) * 1000) / 10 : null;
  batches.sort((a, b) => Number(b.running) - Number(a.running) || b.received - a.received || (a.batch < b.batch ? -1 : 1));
  return { batches, rolls };
}
