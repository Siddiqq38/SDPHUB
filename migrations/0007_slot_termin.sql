-- Papan kapasitas: urutan slot yang digeser, dan pembayaran termin (PKS).
ALTER TABLE orders ADD COLUMN pay_term TEXT;        -- NULL = bayar biasa, 'termin' = tempo
ALTER TABLE orders ADD COLUMN termin_days BIGINT;
ALTER TABLE orders ADD COLUMN slot_at BIGINT;       -- bila digeser: titik urut baru di antrian
ALTER TABLE logs DROP CONSTRAINT IF EXISTS logs_type_check;
ALTER TABLE logs ADD CONSTRAINT logs_type_check CHECK (type IN ('Loss Sales','Reject','Geser Slot'));
