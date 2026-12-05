-- Margin PET film DTF: jumlah file per order dan panjang film terpakai (meter + spasi antar file + nama customer).
ALTER TABLE orders ADD COLUMN files INTEGER;
ALTER TABLE orders ADD COLUMN film_m DOUBLE PRECISION;
