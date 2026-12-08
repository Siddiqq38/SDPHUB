-- Customer internal (toko sendiri) atau external, sales type maklon/retail, basis harga per meter atau per ukuran.
-- Kosong = belum diisi (segment kosong dianggap external).
ALTER TABLE customers ADD COLUMN segment TEXT;     -- internal / external
ALTER TABLE customers ADD COLUMN sales_type TEXT;  -- maklon / retail
ALTER TABLE customers ADD COLUMN pricing TEXT;     -- meter / ukuran
CREATE INDEX idx_customers_segment ON customers (segment);
