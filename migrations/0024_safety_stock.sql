-- Safety stock (titik pengajuan) 12-12: tinta putih DTF 5 botol, tinta lain 2 botol, powder 1 drum / pack, PET film 5 roll (500 m).
-- Sublim (perkiraan, belum berjalan): tinta 2 botol, kertas sublim 200 m, kertas pelindung 100 m, kain (bahan baku mesin press bersatuan meter) 100 m per jenis.
-- Sama dengan reorderV2_() di apps-script/Code.gs. Bisa diubah lagi di Master SKU.
UPDATE skus SET reorder_pcs = 5 WHERE code = 'SDP-DTF-INK-WH';
UPDATE skus SET reorder_pcs = 2 WHERE code IN ('SDP-DTF-INK-CY', 'SDP-DTF-INK-MG', 'SDP-DTF-INK-YL', 'SDP-DTF-INK-BK', 'SDP-SUB-INK-CY', 'SDP-SUB-INK-MG', 'SDP-SUB-INK-YL', 'SDP-SUB-INK-BK');
UPDATE skus SET reorder_pcs = 1 WHERE code = 'SDP-DTF-PWD-01';
UPDATE skus SET reorder_pcs = 500 WHERE code = 'SDP-DTF-FLM-60';
UPDATE skus SET reorder_pcs = 200 WHERE code = 'SDP-SUB-PPR-01';
UPDATE skus SET reorder_pcs = 100 WHERE code = 'SDP-SUB-TSU-01';
UPDATE skus SET reorder_pcs = 100 WHERE machine = 'cal' AND unit = 'meter' AND kind = 'rm' AND code <> 'SDP-SUB-TSU-01' AND COALESCE(reorder_pcs, 0) = 0;
