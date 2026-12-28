-- Hard Cleaner DTF kemasan 100 ml, terpisah dari Cairan Cleaning DTF (kemasan 1 liter). Stok keduanya dalam ml.
-- Sama dengan SKU_SEED dan PACK_SEED_ di apps-script/Code.gs. Nomor 0026 dipakai booking customer (PR 32).
INSERT INTO skus (code, name, svc, unit, stock, min_stock, machine, kind, pack_qty) VALUES
  ('SDP-DTF-CLN-02', 'Hard Cleaner DTF 100 ML', 'dtf', 'ml', 0, 0, 'dtf', 'rm', 100)
ON CONFLICT (code) DO NOTHING;
UPDATE skus SET pack_qty = 1000 WHERE code = 'SDP-DTF-CLN-01' AND pack_qty IS NULL;
