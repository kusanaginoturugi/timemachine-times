PRAGMA foreign_keys = ON;

CREATE TABLE places (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'city',
  latitude REAL,
  longitude REAL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Tokyo',
  parent_id TEXT REFERENCES places(id)
);

CREATE TABLE sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  provider TEXT NOT NULL,
  source_type TEXT NOT NULL,
  base_url TEXT NOT NULL,
  license TEXT NOT NULL,
  trust_weight REAL NOT NULL DEFAULT 0.5 CHECK(trust_weight BETWEEN 0 AND 1),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE source_items (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES sources(id),
  external_id TEXT NOT NULL,
  occurred_at TEXT,
  published_at TEXT,
  title TEXT NOT NULL,
  summary TEXT,
  text_r2_key TEXT,
  canonical_url TEXT NOT NULL,
  location_id TEXT REFERENCES places(id),
  content_hash TEXT NOT NULL,
  rights_status TEXT NOT NULL,
  fetched_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(source_id, external_id),
  UNIQUE(source_id, content_hash)
);
CREATE INDEX source_items_by_date ON source_items(occurred_at, location_id);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  occurred_on TEXT NOT NULL,
  location_id TEXT REFERENCES places(id),
  category TEXT NOT NULL CHECK(category IN ('top','politics','economy','society','local','sports','culture','life','weather','obituary')),
  importance REAL NOT NULL DEFAULT 0 CHECK(importance BETWEEN 0 AND 100),
  confidence REAL NOT NULL DEFAULT 0.5 CHECK(confidence BETWEEN 0 AND 1),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','ready','published','rejected')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX events_edition_lookup ON events(occurred_on, location_id, category, importance DESC);

CREATE TABLE event_sources (
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  source_item_id TEXT NOT NULL REFERENCES source_items(id) ON DELETE CASCADE,
  relation TEXT NOT NULL DEFAULT 'primary',
  PRIMARY KEY(event_id, source_item_id)
);

CREATE TABLE editions (
  id TEXT PRIMARY KEY,
  issue_date TEXT NOT NULL,
  place_id TEXT NOT NULL REFERENCES places(id),
  edition_name TEXT NOT NULL,
  weather_json TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published')),
  UNIQUE(issue_date, place_id, edition_name)
);

CREATE TABLE generation_jobs (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL UNIQUE REFERENCES events(id) ON DELETE CASCADE,
  prompt_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','completed','failed','review')),
  lock_token TEXT,
  locked_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT
);
CREATE INDEX generation_jobs_claim ON generation_jobs(status, created_at);

CREATE TABLE articles (
  id TEXT PRIMARY KEY,
  edition_id TEXT NOT NULL REFERENCES editions(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL UNIQUE REFERENCES events(id) ON DELETE CASCADE,
  section TEXT NOT NULL,
  headline TEXT NOT NULL,
  deck TEXT NOT NULL,
  body TEXT NOT NULL,
  importance REAL NOT NULL CHECK(importance BETWEEN 0 AND 100),
  generated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  model TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'unreviewed' CHECK(review_status IN ('unreviewed','approved','rejected'))
);
CREATE INDEX articles_edition_layout ON articles(edition_id, importance DESC);

CREATE TABLE article_sources (
  article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  source_item_id TEXT NOT NULL REFERENCES source_items(id),
  display_order INTEGER NOT NULL,
  PRIMARY KEY(article_id, source_item_id)
);

INSERT INTO places (id, name, kind, latitude, longitude) VALUES
  ('tokyo', '東京都', 'prefecture', 35.6762, 139.6503);
