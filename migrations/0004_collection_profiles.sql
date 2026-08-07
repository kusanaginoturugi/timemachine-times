CREATE TABLE collection_profiles (
  id TEXT PRIMARY KEY,
  place_id TEXT NOT NULL REFERENCES places(id),
  collector TEXT NOT NULL CHECK(collector IN ('jma_daily')),
  config_json TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(place_id, collector)
);

INSERT INTO collection_profiles (id, place_id, collector, config_json)
VALUES ('jma-daily-tokyo', 'tokyo', 'jma_daily', '{"prec_no":"44","block_no":"47662"}');
