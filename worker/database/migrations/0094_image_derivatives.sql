CREATE TABLE IF NOT EXISTS image_derivatives (
  identity TEXT NOT NULL,
  width INTEGER NOT NULL,
  format TEXT NOT NULL,
  source_path TEXT NOT NULL,
  source_bytes INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (identity, width, format)
);
CREATE INDEX IF NOT EXISTS image_derivatives_created_at ON image_derivatives (created_at);
