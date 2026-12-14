// Read side of the diagnostics events (design 2026-11-02 §5). Auth is the same as every other /api route.
import { Hono, type Context } from "hono";
import { z } from "zod";
import { deferOf, newDiagId, recordEvent } from "../diag/events";
import type { AppEnv } from "../env";

const DAY_MS = 86_400_000;
const UNIT_MS: Record<string, number> = { m: 60_000, h: 3_600_000, d: DAY_MS };

/** "7d", "2h", "30m" or anything Date.parse reads, as the ISO form stored in `at` (so the comparison is lexical). */
function parseTime(v: string, now: number): string | null {
  const rel = /^(\d+)([mhd])$/.exec(v);
  const t = rel ? now - Number(rel[1]) * UNIT_MS[rel[2]] : Date.parse(v);
  // The check is on the Date: a huge "99999999999d" is a number but past what a Date holds, and toISOString would throw.
  const at = new Date(t);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

function parseJson(s: string | null): unknown {
  if (s === null) return null;
  try { return JSON.parse(s); } catch { return null; }
}

type EventRow = Record<string, unknown> & { steps: string | null; context: string | null };

export const diag = new Hono<AppEnv>();

// What the browser sends is capped when stored (recordEvent: 2 KB error, 4 KB stack, 500 per context value), which keeps
// one row within the 8 KB of design §4.3. MAX_BODY only turns away what no report of ours can be.
const MAX_BODY = 64 * 1024;
const ClientError = z.object({
  message: z.string().min(1),
  stack: z.string().optional(),
  route: z.string().optional(),
  build: z.string().optional(),
});

const CollectorError = z.object({
  machine: z.string().min(1),
  // What wl runs (collector/internal/cli: newJobReport, sideJobFailure). Anything else would be an event name no one asked for.
  job: z.enum(["harvest", "review", "plan-judge", "deliverables"]),
  phase: z.string().optional(),
  error: z.string().optional(),
  ms: z.number().optional(),
  counts: z.record(z.string(), z.number()).optional(),
  version: z.string().optional(),
});

/** The body checked against `schema`, or the response refusing it. */
async function readBody<T>(c: Context<AppEnv>, schema: z.ZodType<T>): Promise<{ data: T } | { refusal: Response }> {
  const text = await c.req.text();
  if (text.length > MAX_BODY) return { refusal: c.json({ error: "too large" }, 413) };
  let body: unknown;
  try { body = JSON.parse(text); } catch { return { refusal: c.json({ error: "invalid" }, 400) }; }
  const parsed = schema.safeParse(body);
  return parsed.success ? { data: parsed.data } : { refusal: c.json({ error: "invalid" }, 400) };
}

diag.post("/collector", async (c) => {
  const parsed = await readBody(c, CollectorError);
  if ("refusal" in parsed) return parsed.refusal;
  const { machine, job, phase, error, ms, counts, version } = parsed.data, id = newDiagId();
  recordEvent(c.env, {
    id, kind: "collector", name: job, outcome: "fail", error, ms, context: { machine, phase, counts },
    version: version || "unknown",   // the wl build, not this Worker's
  }, deferOf(c));
  return c.json({ id });
});

diag.post("/client", async (c) => {
  const parsed = await readBody(c, ClientError);
  if ("refusal" in parsed) return parsed.refusal;
  const { message, stack, route, build } = parsed.data;
  recordEvent(c.env, {
    id: newDiagId(), kind: "client", name: "client", outcome: "fail", error: message, stack, context: { route },
    version: build || "unknown",   // the page's build, not this Worker's: an old tab's error stays apart from a current one
  }, deferOf(c));
  return c.body(null, 204);
});

diag.get("/events", async (c) => {
  const q = c.req.query(), now = Date.now(), where: string[] = [], args: unknown[] = [];
  const add = (sql: string, v: unknown) => { args.push(v); where.push(`${sql} ?${args.length}`); };
  // An id is looked up across the whole retention: the user may report it days later.
  const since = q.since ? parseTime(q.since, now) : q.id ? null : new Date(now - DAY_MS).toISOString();
  const until = q.until ? parseTime(q.until, now) : null;
  if ((q.since && !since) || (q.until && !until)) return c.json({ error: "invalid time" }, 400);
  if (q.id) add("id =", q.id.toUpperCase());
  if (since) add("at >=", since);
  if (until) add("at <=", until);
  if (q.kind) add("kind =", q.kind);
  if (q.name) add("name =", q.name);
  if (q.outcome) add("outcome =", q.outcome);
  const asked = Number(q.limit ?? 50);
  const limit = Number.isFinite(asked) ? Math.min(200, Math.max(1, Math.floor(asked))) : 50;
  const { results } = await c.env.DB.prepare(
    `SELECT id, at, kind, name, outcome, status, ms, steps, error, stack, context, version FROM diag_events
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY at DESC, seq DESC LIMIT ${limit}`,
  ).bind(...args).all<EventRow>();
  return c.json({ events: results.map((r) => ({ ...r, steps: parseJson(r.steps), context: parseJson(r.context) })) });
});

diag.get("/summary", async (c) => {
  const now = Date.now(), since = parseTime(c.req.query("since") ?? "1d", now);
  if (!since) return c.json({ error: "invalid time" }, 400);
  const db = c.env.DB;
  // A started row is the start of a run that has (or will have) its own result row.
  // The lower median per group, over the rows `outcome` admits.
  const median = (outcome: string) => db.prepare(
    `WITH r AS (SELECT name, version, ms, ROW_NUMBER() OVER w AS rn, COUNT(*) OVER (PARTITION BY name, version) AS n FROM diag_events
       WHERE at >= ?1 AND ${outcome} AND ms IS NOT NULL WINDOW w AS (PARTITION BY name, version ORDER BY ms))
     SELECT name, version, ms FROM r WHERE rn = (n + 1) / 2`,
  ).bind(since);
  const [groups, medians, okMedians] = await db.batch<any>([
    db.prepare(
      `SELECT name, MIN(kind) AS kind, version, COUNT(*) AS count, SUM(outcome = 'fail') AS fails, MAX(ms) AS max_ms FROM diag_events
       WHERE at >= ?1 AND outcome != 'started' GROUP BY name, version ORDER BY fails DESC, count DESC, name`,
    ).bind(since),
    median("outcome != 'started'"),
    median("outcome = 'ok'"),   // normal speed: a refused run fails fast and would pull p50_ms down
  ]);
  const key = (r: { name: string; version: string | null }) => JSON.stringify([r.name, r.version]);
  const p50 = new Map(medians.results.map((r: any) => [key(r), r.ms as number]));
  const p50Ok = new Map(okMedians.results.map((r: any) => [key(r), r.ms as number]));
  return c.json({
    since,
    // From this request, not the rows: only bad events are written, so the newest row may predate the deployment.
    current_version: c.env.CF_VERSION_METADATA?.id ?? "unknown",
    groups: groups.results.map((g: any) => ({
      name: g.name, kind: g.kind, version: g.version, count: g.count, fails: g.fails, p50_ms: p50.get(key(g)) ?? null, p50_ok: p50Ok.get(key(g)) ?? null, max_ms: g.max_ms,
    })),
  });
});
