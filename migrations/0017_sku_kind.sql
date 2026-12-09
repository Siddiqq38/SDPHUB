-- SKU barang jadi (fg) dan jasa (svc) untuk penjualan di Moka; bahan baku = rm.
ALTER TABLE skus ADD COLUMN kind TEXT NOT NULL DEFAULT 'rm' CHECK (kind IN ('rm','fg','svc'));
INSERT INTO skus (code, name, svc, unit, stock, min_stock, machine, kind) VALUES
  ('SDP-DTF-MKL-CM', 'MAKLON DTF', 'dtf', 'cm', 0, 0, 'dtf', 'svc'),
  ('SDP-DTF-FG-LOGO', 'DTF LOGO', 'dtf', 'pcs', 0, 0, 'dtf', 'fg'),
  ('SDP-DTF-FG-A', 'DTF A', 'dtf', 'pcs', 0, 0, 'dtf', 'fg'),
  ('SDP-DTF-FG-B', 'DTF B', 'dtf', 'pcs', 0, 0, 'dtf', 'fg'),
  ('SDP-DTF-FG-C', 'DTF C', 'dtf', 'pcs', 0, 0, 'dtf', 'fg'),
  ('SDP-DTF-FG-D', 'DTF D', 'dtf', 'pcs', 0, 0, 'dtf', 'fg'),
  ('SDP-SUB-MKL-M', 'MAKLON SUBLIM', 'sub', 'meter', 0, 0, 'subp', 'svc'),
  ('SDP-SUB-FG-PRT', 'SUBLIM PRINT', 'sub', 'meter', 0, 0, 'subp', 'fg'),
  ('SDP-SUB-FG-PRS', 'SUBLIM PRINT + PRESS', 'sub', 'meter', 0, 0, 'cal', 'fg')
ON CONFLICT (code) DO NOTHING;
