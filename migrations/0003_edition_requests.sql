CREATE TABLE edition_requests (
  id TEXT PRIMARY KEY,
  issue_date TEXT NOT NULL,
  place_id TEXT NOT NULL REFERENCES places(id),
  edition_id TEXT NOT NULL REFERENCES editions(id),
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','collecting','generating','ready','failed')),
  error TEXT,
  requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(issue_date, place_id)
);

CREATE INDEX edition_requests_status ON edition_requests(status, requested_at);
