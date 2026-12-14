-- A third agent, 'antigravity' (Google Antigravity CLI; docs/projects/2026-12-01-antigravity/PLAN.md D1, D7).
-- SQLite cannot alter a CHECK, so sessions is rebuilt: the same 22 columns in the same order, with the same types,
-- NOT NULL, DEFAULT and CHECK clauses, only the agent CHECK widened; every row copied by explicit column list; the
-- two indexes recreated. No foreign key, trigger or view refers to sessions.
CREATE TABLE sessions_new (
  id TEXT PRIMARY KEY,
  machine TEXT NOT NULL,
  agent TEXT NOT NULL CHECK (agent IN ('claude-code','codex','antigravity')),
  session_id TEXT NOT NULL,
  cwd TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL,
  active_minutes INTEGER NOT NULL,
  turns INTEGER NOT NULL,
  summary TEXT NOT NULL,
  summary_source TEXT NOT NULL CHECK (summary_source IN ('llm','fallback')),
  task_id TEXT,
  link_method TEXT NOT NULL CHECK (link_method IN ('auto-dir','auto-time','manual','none')),
  summary_edited TEXT,
  minutes_override INTEGER,
  hidden INTEGER NOT NULL DEFAULT 0,
  ts TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  files_written TEXT NOT NULL DEFAULT '[]',
  tokens TEXT,
  active_intervals TEXT,
  artifacts TEXT
);
INSERT INTO sessions_new (id, machine, agent, session_id, cwd, started_at, ended_at, active_minutes, turns, summary,
  summary_source, task_id, link_method, summary_edited, minutes_override, hidden, ts, updated_at, files_written, tokens,
  active_intervals, artifacts)
SELECT id, machine, agent, session_id, cwd, started_at, ended_at, active_minutes, turns, summary,
  summary_source, task_id, link_method, summary_edited, minutes_override, hidden, ts, updated_at, files_written, tokens,
  active_intervals, artifacts
FROM sessions;
DROP TABLE sessions;
ALTER TABLE sessions_new RENAME TO sessions;
CREATE INDEX idx_sessions_started ON sessions(started_at);
CREATE INDEX idx_sessions_task ON sessions(task_id);
