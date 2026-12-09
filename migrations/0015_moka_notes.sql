-- Nota Moka POS yang berisi item DTF, ditarik berkala (hanya baca) untuk dicocokkan dengan pembayaran.
CREATE TABLE moka_notes (
  id          BIGSERIAL PRIMARY KEY,
  payment_no  TEXT NOT NULL UNIQUE,
  outlet_id   TEXT,
  outlet      TEXT,
  created_at  BIGINT NOT NULL,
  customer    TEXT,
  total       BIGINT NOT NULL DEFAULT 0,
  dtf_total   BIGINT NOT NULL DEFAULT 0,
  items       TEXT,
  refunded    INTEGER NOT NULL DEFAULT 0,
  payment_id  BIGINT REFERENCES payments(id) ON DELETE SET NULL,
  synced_at   BIGINT
);
CREATE INDEX idx_moka_notes_created ON moka_notes (created_at);
ALTER TABLE moka_notes ENABLE ROW LEVEL SECURITY;
