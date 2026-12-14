import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { api, resetDb } from "./helpers";
import sql from "../migrations/0021_antigravity_agent.sql?raw";

const db = () => (env as any).DB as D1Database;

// The test DB already has 0021 applied, so its rebuild is replayed here on rows written beforehand: every column of
// every row survives, the indexes come back, and only the agent CHECK changes.
const statements = sql
  .replace(/^\s*--.*$/gm, "")
  .split(";")
  .map((s) => s.trim())
  .filter(Boolean);

const insert = (id: string, agent: string) =>
  db().prepare(
    `INSERT INTO sessions (id, machine, agent, session_id, cwd, started_at, ended_at, active_minutes, turns, summary,
       summary_source, task_id, link_method, summary_edited, minutes_override, hidden, ts, updated_at, files_written,
       tokens, active_intervals, artifacts)
     VALUES (?1, 'mac', ?2, ?1 || '-sid', '/w', '2026-11-01T00:00:00Z', '2026-11-01T01:00:00Z', 60, 3, 'sum', 'llm',
       'T1', 'auto-dir', 'edited', 45, 1, '2026-11-01T09:00:00', '2026-11-01T01:00:00Z', '["/w/a.md"]',
       '{"by_model":{}}', '[["2026-11-01T00:00:00Z","2026-11-01T01:00:00Z"]]', '[]')`,
  ).bind(id, agent);

const schema = async () =>
  (await db().prepare("SELECT type, name, sql FROM sqlite_master WHERE tbl_name = 'sessions' ORDER BY type, name").all()).results;

describe("migration 0021", () => {
  beforeEach(resetDb);

  it("is the rebuild: create, copy, drop, rename, two indexes", () => {
    expect(statements.map((s) => s.split(/\s+/).slice(0, 3).join(" "))).toEqual([
      "CREATE TABLE sessions_new",
      "INSERT INTO sessions_new",
      "DROP TABLE sessions",
      "ALTER TABLE sessions_new",
      "CREATE INDEX idx_sessions_started",
      "CREATE INDEX idx_sessions_task",
    ]);
  });

  it("keeps every row and column, and the indexes", async () => {
    await db().batch([insert("S1", "claude-code"), insert("S2", "codex"), insert("S3", "antigravity")]);
    // A row with the defaults and NULLs the collector leaves.
    await db().prepare(
      `INSERT INTO sessions (id, machine, agent, session_id, cwd, started_at, ended_at, active_minutes, turns, summary,
         summary_source, link_method, ts, updated_at) VALUES ('S4','win','codex','x','C:\\w','a','b',0,0,'','fallback','none','t','u')`,
    ).run();
    const before = (await db().prepare("SELECT * FROM sessions ORDER BY id").all()).results;
    const schemaBefore = await schema();
    await db().batch(statements.map((s) => db().prepare(s)));
    expect((await db().prepare("SELECT * FROM sessions ORDER BY id").all()).results).toEqual(before);
    expect(await schema()).toEqual(schemaBefore);
    expect(before).toHaveLength(4);
    expect(Object.keys(before[0] as object)).toHaveLength(22);
  });

  it("accepts antigravity and still refuses an unknown agent", async () => {
    await insert("S1", "antigravity").run();
    await expect(insert("S2", "gemini").run()).rejects.toThrow(/CHECK constraint failed/);
  });

  it("lets the collector ingest an antigravity session", async () => {
    const r = await api("/api/ingest/sessions", {
      method: "POST",
      body: JSON.stringify({
        machine: "macmini",
        sessions: [{
          kind: "session", id: "Sagy00001", machine: "macmini", agent: "antigravity", session_id: "agy-1", cwd: "/w",
          started_at: "2026-11-30T01:00:00+00:00", ended_at: "2026-11-30T02:00:00+00:00", active_minutes: 60, turns: 2,
          summary: "s", summary_source: "llm", task_id: null, link_method: "none", ts: "2026-11-30T11:00:00",
        }],
      }),
    });
    expect(await r.json()).toEqual({ inserted: 1, updated: 0 });
    expect((await db().prepare("SELECT agent FROM sessions WHERE id = 'Sagy00001'").first<{ agent: string }>())!.agent)
      .toBe("antigravity");
  });
});
