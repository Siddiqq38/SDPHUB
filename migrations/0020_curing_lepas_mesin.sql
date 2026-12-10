-- Curing setelah selesai cetak (finished_at terisi) tidak memakai mesin DTF: order berikutnya boleh mulai cetak.
-- Status 'curing' tanpa finished_at (alur lama) tetap dihitung memakai mesin.
DROP INDEX IF EXISTS idx_one_job_per_machine;
CREATE UNIQUE INDEX idx_one_job_per_machine ON orders(stage) WHERE status = 'produksi' OR (status = 'curing' AND finished_at IS NULL);
