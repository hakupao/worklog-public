// Records every /api 5xx and slow request, and puts the id on 5xx responses (design 2026-11-02 §4.1, §6).
import type { Context, ErrorHandler, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "../env";
import { deferOf, diagDeps, newDiagId, recordEvent } from "./events";
import { redactedError } from "./op";

/** Hands a caught error to the middleware, for a route that answers 5xx itself. */
export function noteDiagError(c: Context<AppEnv>, e: unknown): void {
  c.set("diagError", e);
}

/** This request's id; a sub-app called without the middleware (tests) has none, and gets one for its op rows. */
export const diagIdOf = (c: Context<AppEnv>): string => c.get("diagId") ?? newDiagId();

const INTERNAL_ERROR = { error: "internal error" };

/** app.onError: an uncaught exception becomes a JSON 500; the middleware then records it from c.error and adds the id. */
export const diagOnError: ErrorHandler<AppEnv> = (e, c) => {
  if (e instanceof HTTPException) return e.getResponse();
  console.error("[api] uncaught", e.stack ?? String(e));
  return c.json(INTERNAL_ERROR, 500);
};

function slowAfterMs(route: string): number {
  if (/\/pdf\/compose\/(generate|text)$/.test(route)) return 60_000;   // both wait for the model
  if (/\/pdf(\/|$)/.test(route)) return 15_000;
  return 5_000;
}

function routeName(c: Context<AppEnv>): string {
  try { return `${c.req.method} ${c.req.routePath}`; }
  catch { return `${c.req.method} (unknown route)`; }
}

/** Only allowed path parameters; the raw path could hold anything. */
function pathContext(c: Context<AppEnv>): Record<string, unknown> | undefined {
  const week = c.req.param("week" as never) as string | undefined;
  return week && /^\d{4}-W\d{2}$/.test(week) ? { week } : undefined;
}

async function withDiagId(res: Response, id: string): Promise<Response> {
  let body: unknown;
  if (res.headers.get("Content-Type")?.includes("application/json")) {
    try { body = await res.clone().json(); } catch { /* not really JSON: leave the body alone */ }
  }
  const headers = new Headers(res.headers);
  headers.set("X-Diag-Id", id);
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  }
  headers.delete("Content-Length");
  return new Response(JSON.stringify({ ...body, diag_id: id }), { status: res.status, statusText: res.statusText, headers });
}

function record(c: Context<AppEnv>, id: string, ms: number) {
  const status = c.res.status, fail = status >= 500;
  const name = routeName(c);
  if (!fail && (status >= 400 || ms <= slowAfterMs(name))) return;
  const raw = c.get("diagError") ?? c.error;
  // A JSON.parse message quotes its input, which may be a request body or a model's reply (design §4.5).
  const e = raw instanceof SyntaxError ? redactedError(raw) : raw;
  recordEvent(c.env, {
    id, kind: "request", name, outcome: fail ? "fail" : "slow", status, ms,
    error: fail && e !== undefined ? String(e) : undefined,
    stack: fail && e instanceof Error ? e.stack : undefined,
    context: pathContext(c),
  }, deferOf(c));
}

export const diagMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const id = newDiagId();
  c.set("diagId", id);
  // Diagnostics never record themselves: a failing report must not write another report.
  if (c.req.path === "/api/diag" || c.req.path.startsWith("/api/diag/")) return next();
  const start = diagDeps.now();
  try {
    await next();
  } catch (e) {
    // Hono's compose only routes Error instances to onError; anything else thrown arrives here.
    noteDiagError(c, e);
    console.error("[api] uncaught", String(e));
    c.res = undefined;
    c.res = c.json(INTERNAL_ERROR, 500);
  }
  try {
    record(c, id, diagDeps.now() - start);
  } catch (e) {
    console.error("[diag] record failed:", String(e));
  }
  try {
    if (c.res.status >= 500) {
      const res = await withDiagId(c.res, id);
      c.res = undefined;
      c.res = res;
    }
  } catch (e) {
    console.error("[diag] adding the id failed:", String(e));
  }
};
