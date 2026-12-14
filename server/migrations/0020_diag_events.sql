-- Append-only diagnostics events, kept 30 days (design 2026-11-02 §4). id is the short code shown to the user and shared
-- by every row of one request or run; it is not unique.
CREATE TABLE diag_events (
  seq     INTEGER PRIMARY KEY AUTOINCREMENT,
  id      TEXT NOT NULL,
  at      TEXT NOT NULL,
  kind    TEXT NOT NULL,
  name    TEXT NOT NULL,
  outcome TEXT NOT NULL,
  status  INTEGER,
  ms      INTEGER,
  steps   TEXT,
  error   TEXT,
  stack   TEXT,
  context TEXT,
  version TEXT
);
CREATE INDEX idx_diag_at ON diag_events (at);
CREATE INDEX idx_diag_name_at ON diag_events (name, at);
CREATE INDEX idx_diag_id ON diag_events (id);
