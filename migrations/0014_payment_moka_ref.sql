-- Nomor nota Moka POS (opsional) pada pembayaran, untuk rekonsiliasi dengan penjualan di Moka.
ALTER TABLE payments ADD COLUMN moka_ref TEXT;
CREATE INDEX idx_payments_moka_ref ON payments (moka_ref);
