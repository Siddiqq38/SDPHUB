-- Isi standar per kemasan untuk GR (mis. 1 botol tinta = 1000 ml, 1 roll PET film = 100 m). Kosong = tidak diatur.
ALTER TABLE skus ADD COLUMN pack_qty DOUBLE PRECISION;
UPDATE skus SET pack_qty = 100 WHERE code = 'SDP-DTF-FLM-60' AND pack_qty IS NULL;
UPDATE skus SET pack_qty = 1000 WHERE code IN ('SDP-DTF-INK-WH','SDP-DTF-INK-CY','SDP-DTF-INK-MG','SDP-DTF-INK-YL','SDP-DTF-INK-BK','SDP-SUB-INK-CY','SDP-SUB-INK-MG','SDP-SUB-INK-YL','SDP-SUB-INK-BK') AND pack_qty IS NULL;
