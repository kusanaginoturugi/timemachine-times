CREATE TABLE collection_profiles_next (
  id TEXT PRIMARY KEY,
  place_id TEXT NOT NULL REFERENCES places(id),
  collector TEXT NOT NULL CHECK(collector IN ('jma_daily', 'jma_earthquake_catalog')),
  config_json TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(place_id, collector)
);

INSERT INTO collection_profiles_next (id, place_id, collector, config_json, active, created_at)
SELECT id, place_id, collector, config_json, active, created_at FROM collection_profiles;

DROP TABLE collection_profiles;
ALTER TABLE collection_profiles_next RENAME TO collection_profiles;

INSERT INTO sources (id, name, provider, source_type, base_url, license, trust_weight) VALUES
  ('jma-earthquake-catalog', '気象庁 地震月報（カタログ編）', '気象庁', 'official_observation', 'https://www.data.jma.go.jp/eqev/data/bulletin/hypo.html', '気象庁ホームページ利用上の注意を確認して利用', 1.0);

INSERT INTO collection_profiles (id, place_id, collector, config_json) VALUES
  ('jma-earthquake-tokyo', 'tokyo', 'jma_earthquake_catalog', '{"min_year":1919,"max_year":2023,"latitude_min":34,"latitude_max":37,"longitude_min":138,"longitude_max":141,"min_magnitude":3.0}');
