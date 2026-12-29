# Tigalapan Grafika Print Hub

Aplikasi internal Tigalapan Grafika (sebelumnya SDP) (DTF dan Sublim), PT Tigalapan Sukses Indonesia. Alur mengikuti diagram **WIC-OPR-005** dan simulasi yang disetujui (26 November 2026).

Platform: **GitHub + Vercel + Supabase**. Hono + TypeScript (fungsi Vercel), Postgres dan Storage Supabase, frontend HTML/JS tanpa build. Bahasa Indonesia, WITA, rupiah.

## Dua pilihan backend
| Backend | Pengaturan `public/config.js` | Panduan |
|---|---|---|
| Google Spreadsheet (sementara) | `sheetsUrl` diisi URL Web App | [docs/SPREADSHEET.md](docs/SPREADSHEET.md) |
| Supabase | `sheetsUrl` kosong | [docs/DEPLOY-VERCEL.md](docs/DEPLOY-VERCEL.md) |

`apps-script/Code.gs` dan `src/` memuat aturan yang sama; bila aturan diubah, ubah keduanya lalu jalankan kedua uji.

## Alur
CS atau Store Head input order dengan file final (desain sudah difilter CS, tanpa cek file oleh Operator), **lunas** (dikonfirmasi FAT), antrian, cetak DTF satu langkah sampai selesai cetak (powder dan curing 130-150 °C 60-90 detik di mesin; Sublim: print kertas lalu press), QC (reject masuk Log QC FRM-OPR-005 dan dicetak ulang), kemas dan label, siap kirim, serah terima.

QC pagi mesin (STD-OPR-006): checklist, foto wajib, diperiksa SPV; produksi hanya terkunci bila SPV menahan. Customer B2B baru diverifikasi CRM.

## Margin PET film DTF
Film terpakai = meter order + (jumlah file x spasi antar file + ruang nama customer) / 100. Bawaan 2 cm dan 2 cm, diubah di Pengaturan (`filmGapCm`, `filmNameCm`). Jadwal kapasitas dan rekomendasi roll memakai angka ini agar sama dengan SO PET film.

## Cycle Count bahan baku
Menu **Cycle Count** (FAT, SPV, Manager, Gudang) menggantikan stock opname. Petugas memulai sesi per SKU atau bin, menimbang roll / kemasan tanpa melihat stok sistem, lalu FAT / SPV / Manager memposting selisihnya ke kartu stok (jenis `Cycle Count`). Sisa dihitung dari baseline per SKU: (berat kotor - berat wadah) / berat isi acuan x isi acuan. Contoh PET film: selongsong 1.000 g, 1.000 g per 10 m, roll 8 kg = 70 m. Selisih di atas 2% wajib diberi keterangan. Tab Laporan inventory menampilkan stok per batch, ID roll, bin, dan tanggal datang, bisa diunduh CSV.

## Alur PET film DTF
GR (batch + nomor roll) → put away ke bin → **loading** ke mesin DTF (Production Board) → printing. Semua pemakaian dipotong dari roll yang terpasang:
- Kegiatan harian (internal usage): cek nozzle 20 cm, test print QC 10 cm, test PET film baru 45 cm, margin akhir roll 45 cm (bawaan di Pengaturan, cm aktual boleh diisi).
- Test print cetak: yield (dipakai order) atau reject. Reject harian: cm + alasan.
- Order DTF: **area desain** (ditagihkan, yield) dan **area print** (memotong film; kelebihannya = margin cetak). Selesai cetak memotong otomatis dari roll terpasang.
- Laporan per batch (Stok > PET film per batch, dan Report): GR, yield, internal usage, reject, selisih, sisa.

## Isi repo
| Lokasi | Isi |
|---|---|
| `src/domain.ts` | Aturan bisnis: peran, hak akses, harga retail, checklist |
| `src/routes/` | `auth`, `orders` (alur order), `ops` (QC pagi, pelanggan, stok, master), `state`, `files`, `public` |
| `src/db.ts`, `src/storage.ts` | Adapter Postgres dan Supabase Storage |
| `public/` | Aplikasi web |
| `migrations/` | Skema Postgres |
| `api/index.mjs` | Fungsi Vercel hasil bundel (`npm run build:vercel`) |
| `prototype/` | Simulasi klik tanpa server |

## Lokal
```bash
npm install
npm run dev          # http://127.0.0.1:8787, data dikosongkan tiap dijalankan (FRESH=0 untuk mempertahankan)
npm test             # uji unit
npm run test:e2e     # terminal lain, pada server yang baru dijalankan
```
Master pertama lokal: langkah bootstrap di [docs/DEPLOY-VERCEL.md](docs/DEPLOY-VERCEL.md), token dev `token-uji-lokal-0123456789`.

## Dokumen
[Deploy](docs/DEPLOY-VERCEL.md) · [Panduan per peran](docs/PANDUAN-PERAN.md) · [Bukti pengujian](docs/BUKTI-PENGUJIAN.md) · [Batas implementasi](docs/BATAS-IMPLEMENTASI.md)
