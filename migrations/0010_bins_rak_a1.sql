-- Bin awal: satu rak (A1) dengan 10 bin. Hanya diisi saat tabel bins masih kosong.
INSERT INTO bins (code, note, created_at)
SELECT 'A1-' || lpad(n::text, 2, '0'), 'Rak A1', (extract(epoch FROM now()) * 1000)::bigint
FROM generate_series(1, 10) AS n
WHERE NOT EXISTS (SELECT 1 FROM bins);
