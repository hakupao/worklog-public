// A key operation's run as one row, with step timings (design 2026-11-02 §4.2). Runs that write only when they did
// something (translate.sweep, digest.refresh) call recordEvent themselves.
import type { Env } from "../env";
import { diagDeps, recordEvent } from "./events";

export type Op = {
  /** Times `fn`; a step run twice adds up. A failing step keeps its time and is named in context.failed_step. */
  step<S>(name: string, fn: () => Promise<S>): Promise<S>;
  /** Adds to the context of the result row. */
  note(ctx: Record<string, unknown>): void;
};

const textOf = (e: unknown): string => {
  try { return String(e); } catch { return "unprintable error"; }
};

/** The result row is written and the error rethrown untouched. An error that may quote a model's reply or a 案件 name
 *  must be turned into redactedError before it gets here. `announce` writes a `started` row first, for an operation
 *  the runtime may kill (no result row follows then). */
export async function withOp<T>(
  env: Env, defer: ((p: Promise<unknown>) => void) | undefined,
  opts: { id: string; name: string; context?: Record<string, unknown>; announce?: boolean },
  fn: (op: Op) => Promise<T>,
): Promise<T> {
  const start = diagDeps.now(), steps: Record<string, number> = {}, context = { ...opts.context };
  const row = { id: opts.id, kind: "op", name: opts.name } as const;
  const op: Op = {
    async step(name, run) {
      const t = diagDeps.now();
      try {
        return await run();
      } catch (e) {
        context.failed_step ??= name;
        throw e;
      } finally {
        steps[name] = (steps[name] ?? 0) + diagDeps.now() - t;
      }
    },
    note(ctx) { Object.assign(context, ctx); },
  };
  const finish = () => ({ ...row, ms: diagDeps.now() - start, steps, context: Object.keys(context).length ? context : undefined });
  if (opts.announce) recordEvent(env, { ...row, outcome: "started", context: opts.context }, defer);
  try {
    const out = await fn(op);
    recordEvent(env, { ...finish(), outcome: "ok" }, defer);
    return out;
  } catch (e) {
    recordEvent(env, { ...finish(), outcome: "fail", error: textOf(e), stack: e instanceof Error ? e.stack : undefined }, defer);
    throw e;
  }
}

/** The stack below its heading: V8 starts a stack with the message, and a JSON.parse message quotes its input. */
function framesOf(e: Error): string {
  const stack = e.stack ?? "";
  const at = e.message ? stack.indexOf(e.message) : -1;
  const below = at < 0 ? stack : stack.slice(at + e.message.length);
  return below.split("\n").filter((l) => /^\s+at /.test(l)).join("\n");
}

const isD1 = (e: unknown) => e instanceof Error && e.message.startsWith("D1_");

/** Design §4.5: for an error that may quote a reply or a name, only its class, an API error's status and type, its
 *  length, and the frames. A D1 error quotes neither and is what a diagnosis needs, so it comes back as it is. */
export function redactedError(e: unknown): Error {
  if (isD1(e)) return e as Error;
  const kind = e instanceof Error ? e.constructor.name : typeof e;
  const { status, type } = (e ?? {}) as { status?: unknown; type?: unknown };
  const api = typeof status === "number" ? ` status ${status}${typeof type === "string" ? ` ${type}` : ""}` : "";
  const out = new Error(`${kind}${api} (${textOf(e).length} chars)`);
  out.stack = `Error: ${out.message}${e instanceof Error ? `\n${framesOf(e)}` : ""}`;
  return out;
}

/** What may be recorded of an error raised around a model call: redacted when it came from the call itself
 *  (`fromModel`), is an API error, or is a parse or schema error, whose text quotes its input; otherwise as it is. */
export function recordableError(e: unknown, fromModel = false): Error {
  const quoting = e instanceof SyntaxError || (e instanceof Error && e.name === "ZodError") || typeof (e as { status?: unknown } | null | undefined)?.status === "number";
  return !fromModel && !quoting && e instanceof Error ? e : redactedError(e);
}
