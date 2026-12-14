// Diagnostics event store (design 2026-11-02 §4–5). Recording must never affect the request being recorded: everything
// here swallows its own errors, and the write itself runs outside the response.
import type { Context } from "hono";
import type { Env } from "../env";

export type DiagEvent = {
  id: string;
  kind: "request" | "op" | "client" | "collector";
  name: string;
  outcome: "started" | "ok" | "slow" | "fail";
  status?: number;
  ms?: number;
  steps?: Record<string, number>;
  error?: string;
  stack?: string;
  context?: Record<string, unknown>;
  version?: string;
};

// Mutable so tests can move the clock (same pattern as pdfDeps).
export const diagDeps = { now: () => Date.now() };

const ID_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";   // Crockford base32

export function newDiagId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(5));
  let id = "";
  for (const b of bytes) id += ID_ALPHABET[b % 32];
  return id;
}

// A user name may hold spaces: taken up to the next path separator when one follows on the line, else up to whitespace.
// Prose between a bare home path and a later path goes with it; losing text is the safe direction here.
const HOME_USER = String.raw`(?:[^\\/"':)\n]+(?=[\\/])|[^\\/\s"':)]+)`;
const WINDOWS_HOME = new RegExp(String.raw`\b[A-Za-z]:[\\/]+Users[\\/]+${HOME_USER}`, "gi");
const UNIX_HOME = new RegExp(`/(?:Users|home)/${HOME_USER}`, "g");

/** The one cleaning function for everything free-form that is stored. The JWT rule runs first: a JWT is often behind "Bearer". */
export function scrub(s: string, max: number): string {
  // Capped first: these patterns can backtrack, and a long client-sent string must not cost real CPU.
  return s.slice(0, max + 1024)
    .replace(/\beyJ[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*/g, "[jwt]")
    .replace(/\bBearer\s+[^\s"',;]+/gi, "Bearer [token]")
    .replace(/\bsk-ant-[A-Za-z0-9_-]+/g, "[key]")
    .replace(/\bx-api-key["']?\s*[:=]\s*["']?[^\s"',;]+/gi, "x-api-key: [key]")
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s?#"'<>]*|\/[^\s?#"'<>]*)[?#][^\s"'<>]*/gi, "$1")
    .replace(/\?[^\s"'<>=]*=[^\s"'<>]*/g, "")
    .replace(WINDOWS_HOME, "~")
    .replace(UNIX_HOME, "~")
    .slice(0, max);
}

const MAX_ERROR = 2000, MAX_STACK = 4000, MAX_NAME = 200, MAX_VERSION = 100, MAX_CONTEXT_VALUE = 500, MAX_CONTEXT = 4000;

const unstorable = (v: unknown) => v === undefined || typeof v === "function" || typeof v === "symbol";

function scrubValue(v: unknown, depth: number): unknown {
  if (typeof v === "string") return scrub(v, MAX_CONTEXT_VALUE);
  if (v === null || typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v !== "object") return String(v);   // bigint: JSON.stringify would throw
  if (depth >= 3) return "[nested]";
  if (Array.isArray(v)) return v.slice(0, 50).filter((x) => !unstorable(x)).map((x) => scrubValue(x, depth + 1));
  return Object.fromEntries(Object.entries(v).filter(([, x]) => !unstorable(x)).map(([k, x]) => [scrub(k, 100), scrubValue(x, depth + 1)]));
}

function contextJson(ctx: Record<string, unknown> | undefined, dropped: number): string | null {
  if (!ctx && !dropped) return null;
  const clean = { ...(scrubValue(ctx ?? {}, 0) as Record<string, unknown>), ...(dropped ? { dropped } : {}) };
  const json = JSON.stringify(clean);
  return json.length <= MAX_CONTEXT ? json : JSON.stringify({ truncated: true, ...(dropped ? { dropped } : {}) });
}

// Rate limit, per Worker instance and per event name (design §5): the main guard against a failure storm using up the
// D1 free quota. Once an id is admitted all its later rows land. Only admissions are cached: failures come first, so a
// `fail` row is still judged on the fail quota when the same id's `started` row was refused.
const FAIL_PER_MINUTE = 20, OTHER_PER_MINUTE = 5, WINDOW_MS = 60_000, MAX_TRACKED = 1000;
// `dropped` counts rows, not ids or requests; the next written row of that name carries it as context.dropped.
type Bucket = { start: number; fail: number; other: number; dropped: number };
const buckets = new Map<string, Bucket>();
const admitted = new Map<string, true>();

function remember<V>(map: Map<string, V>, key: string, value: V) {
  map.set(key, value);
  if (map.size > MAX_TRACKED) map.delete(map.keys().next().value!);
}

function bucketOf(name: string, now: number): Bucket {
  let b = buckets.get(name);
  if (!b) { b = { start: now, fail: 0, other: 0, dropped: 0 }; remember(buckets, name, b); }
  if (now - b.start >= WINDOW_MS) { b.start = now; b.fail = 0; b.other = 0; }
  return b;
}

function admit(ev: DiagEvent, b: Bucket): boolean {
  if (admitted.has(ev.id)) return true;
  const ok = ev.outcome === "fail" ? b.fail < FAIL_PER_MINUTE : b.other < OTHER_PER_MINUTE;
  if (ok) {
    if (ev.outcome === "fail") b.fail++; else b.other++;
    remember(admitted, ev.id, true);
  }
  return ok;
}

/** For tests: instances are long-lived, the limiter is module state. */
export function resetDiagLimits() { buckets.clear(); admitted.clear(); }

function logFailure(e: unknown) {
  try { console.error("[diag] write failed:", String(e)); } catch { /* nothing left to do */ }
}

export function recordEvent(env: Env, ev: DiagEvent, defer: (p: Promise<unknown>) => void = (p) => { p.catch(() => {}); }): void {
  try {
    const now = diagDeps.now(), name = scrub(ev.name, MAX_NAME), b = bucketOf(name, now);
    if (!admit(ev, b)) { b.dropped++; return; }
    const dropped = b.dropped;
    b.dropped = 0;
    const version = scrub(ev.version ?? env.CF_VERSION_METADATA?.id ?? "unknown", MAX_VERSION);
    const write = env.DB.prepare(
      `INSERT INTO diag_events (id, at, kind, name, outcome, status, ms, steps, error, stack, context, version)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
    ).bind(
      ev.id, new Date(now).toISOString(), ev.kind, name, ev.outcome, ev.status ?? null,
      ev.ms === undefined ? null : Math.round(ev.ms),
      ev.steps ? JSON.stringify(ev.steps) : null,
      ev.error === undefined ? null : scrub(ev.error, MAX_ERROR),
      ev.stack === undefined ? null : scrub(ev.stack, MAX_STACK),
      contextJson(ev.context, dropped), version,
    ).run().catch(logFailure);
    defer(write);
  } catch (e) {
    logFailure(e);
  }
}

/** waitUntil when the request has an ExecutionContext. Hono's c.executionCtx throws when it has none (tests, sub-app .request()). */
export function deferOf(c: Pick<Context, "executionCtx">): (p: Promise<unknown>) => void {
  try {
    const ctx = c.executionCtx;
    return (p) => ctx.waitUntil(p);
  } catch {
    return (p) => { p.catch(() => {}); };
  }
}

export async function pruneDiag(db: D1Database, now: number): Promise<void> {
  await db.prepare("DELETE FROM diag_events WHERE at < ?1").bind(new Date(now - 30 * 86_400_000).toISOString()).run();
}
