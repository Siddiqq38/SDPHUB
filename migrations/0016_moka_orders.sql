-- Order dibuat otomatis dari nota Moka: nomor nota di order, dan status lunas nota di Moka.
ALTER TABLE orders ADD COLUMN moka_ref TEXT;
CREATE UNIQUE INDEX idx_orders_moka_ref ON orders (moka_ref) WHERE moka_ref IS NOT NULL;
ALTER TABLE moka_notes ADD COLUMN paid INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders DROP CONSTRAINT orders_source_check;
ALTER TABLE orders ADD CONSTRAINT orders_source_check CHECK (source IN ('WhatsApp','Datang langsung','Toko','Moka'));
ALTER TABLE payments DROP CONSTRAINT payments_method_check;
ALTER TABLE payments ADD CONSTRAINT payments_method_check CHECK (method IN ('Transfer','QRIS','Tunai','Moka'));
