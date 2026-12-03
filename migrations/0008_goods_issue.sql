-- Nomor Goods Issue pada serah terima.
ALTER TABLE orders ADD COLUMN gi_no TEXT;
CREATE UNIQUE INDEX idx_orders_gi ON orders (gi_no) WHERE gi_no IS NOT NULL;
