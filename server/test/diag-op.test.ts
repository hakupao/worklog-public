// server/test/diag-op.test.ts
import puppeteer from "@cloudflare/puppeteer";
import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { scheduled, DIGEST_CRON } from "../src/cron";
import { diagDeps, resetDiagLimits } from "../src/diag/events";
import { diagMiddleware, diagOnError } from "../src/diag/middleware";
import { recordableError, redactedError, withOp } from "../src/diag/op";
import type { AppEnv, Env } from "../src/env";
import { SWEEP_LIMIT, sweepAndRecord } from "../src/i18n/sweep";
import { refreshDigests } from "../src/report/digests";
import { PdfBusy, htmlToPdf, pdfDeps } from "../src/report/pdf/browser";
import { composeDeps } from "../src/routes/pdf-compose";
import { reports } from "../src/routes/reports";
import { fakeAnthropic } from "./fake-anthropic";
import { api, resetDb } from "./helpers";

const DB = (env as any).DB as D1Database;
const E = { DB } as Env;
const WEEK = "2026-W40";
const SECRET = "SECRET-REPLY";
const realNow = diagDeps.now, realPdf = pdfDeps.htmlToPdf, realClient = composeDeps.client;

const rows = async () => (await DB.prepare("SELECT * FROM diag_events ORDER BY seq").all<any>()).results;
const named = async (name: string) => (await rows()).filter((r) => r.name === name);
/** Everything a row stores as free text: the assertions on what must never be recorded look at all of it. */
const stored = (r: any) => [r.error, r.stack, r.context, r.steps].join("\n");

function fakeCtx() {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => { pending.push(p); }, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
  return { ctx, flush: () => Promise.all(pending) };
}

/** The reports routes with the real middleware in front; rows have landed when this returns. */
async function through(path: string, init: RequestInit = {}, extra: Partial<Env> = {}) {
  const app = new Hono<AppEnv>();
  app.use("/api/*", diagMiddleware);
  app.onError(diagOnError);
  app.route("/api/reports", reports);
  const { ctx, flush } = fakeCtx();
  const r = await app.fetch(new Request(`http://t.test/api/reports/${WEEK}${path}`, init), { DB, ...extra } as Env, ctx);
  await flush();
  return r;
}

/** A model answer whose text block is exactly `text`, not JSON. */
const rawReply = (text: string) => new Response(JSON.stringify({
  id: "m", type: "message", role: "assistant", model: "x", content: [{ type: "text", text }],
  stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
}), { status: 200, headers: { "content-type": "application/json" } });

const task = (id: string, title: string) => api(`/api/tasks/${id}`, { method: "PUT", body: JSON.stringify({
  requester: "田中", title, status: "open", received_at: "2026-09-01", machine: "m", ts: "2026-09-01T09:00:00" }) });
const session = (id: string, at: string, task_id: string) => ({
  id, machine: "m", agent: "claude-code", session_id: `${id}-f`, cwd: "/w", started_at: at,
  ended_at: new Date(Date.parse(at) + 3_600_000).toISOString(), active_minutes: 60, turns: 3,
  summary: `did ${id}`, summary_source: "llm", task_id, link_method: "manual", ts: "2026-09-28T12:00:00" });
async function seedWeek() {
  await task("A", "帳票修正");
  await api("/api/ingest/sessions", { method: "POST", body: JSON.stringify({ machine: "m", sessions: [session("S1", "2026-09-28T01:00:00Z", "A")] }) });
}

beforeEach(async () => {
  await resetDb();
  await DB.prepare("DELETE FROM diag_events").run();
  resetDiagLimits();
});
afterEach(() => {
  diagDeps.now = realNow; pdfDeps.htmlToPdf = realPdf; composeDeps.client = realClient;
  vi.restoreAllMocks();
});

describe("withOp", () => {
  it("writes ok with the steps and everything noted", async () => {
    let t = 1000;
    diagDeps.now = () => t;
    const out = await withOp(E, undefined, { id: "OK001", name: "x.op", context: { week: WEEK } }, async (op) => {
      await op.step("first", async () => { t += 30; });
      const v = await op.step("second", async () => { t += 5; return "value"; });
      op.note({ extra: 1 });
      return v;
    });
    expect(out).toBe("value");
    await vi.waitFor(async () => expect(await rows()).toHaveLength(1));
    const [r] = await rows();
    expect(r).toMatchObject({ id: "OK001", kind: "op", name: "x.op", outcome: "ok", ms: 35 });
    expect(JSON.parse(r.steps)).toEqual({ first: 30, second: 5 });
    expect(JSON.parse(r.context)).toEqual({ week: WEEK, extra: 1 });
  });

  it("a step run twice adds up", async () => {
    let t = 0;
    diagDeps.now = () => t;
    const { ctx, flush } = fakeCtx();
    await withOp(E, (p) => ctx.waitUntil(p), { id: "TWICE", name: "x.op" }, async (op) => {
      await op.step("s", async () => { t += 2; });
      await op.step("s", async () => { t += 3; });
    });
    await flush();
    expect(JSON.parse((await rows())[0].steps)).toEqual({ s: 5 });
  });

  it("a throw writes fail, keeps the failing step's time, names it, and rethrows the same error", async () => {
    let t = 0;
    diagDeps.now = () => t;
    const boom = new Error("boom");
    const { ctx, flush } = fakeCtx();
    await expect(withOp(E, (p) => ctx.waitUntil(p), { id: "FAIL1", name: "x.op" }, async (op) => {
      await op.step("fine", async () => { t += 1; });
      await op.step("stuck", async () => { t += 7; throw boom; });
    })).rejects.toBe(boom);
    await flush();
    const [r] = await rows();
    expect(r).toMatchObject({ outcome: "fail", error: "Error: boom" });
    expect(r.stack).toContain("diag-op.test");
    expect(JSON.parse(r.steps)).toEqual({ fine: 1, stuck: 7 });
    expect(JSON.parse(r.context)).toEqual({ failed_step: "stuck" });
  });

  it("announce writes started first, with the same id and the opening context", async () => {
    const { ctx, flush } = fakeCtx();
    await withOp(E, (p) => ctx.waitUntil(p), { id: "ANN01", name: "x.op", context: { week: WEEK }, announce: true }, async (op) => {
      op.note({ later: true });
      await flush();
      expect((await rows()).map((r) => r.outcome)).toEqual(["started"]);
    });
    await flush();
    const all = await rows();
    expect(all.map((r) => r.outcome).sort()).toEqual(["ok", "started"]);
    expect(new Set(all.map((r) => r.id))).toEqual(new Set(["ANN01"]));
    expect(JSON.parse(all.find((r) => r.outcome === "started").context)).toEqual({ week: WEEK });
  });

  it("a recording that fails changes nothing about the result", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = { prepare: () => { throw new Error("no db"); } } as unknown as D1Database;
    await expect(withOp({ DB: broken } as Env, undefined, { id: "NODB1", name: "x.op", announce: true }, async () => 7)).resolves.toBe(7);
    expect(quiet).toHaveBeenCalled();
  });
});

describe("redactedError", () => {
  it("keeps the class, an HTTP status and the length, never the text; frames survive", () => {
    let parse: unknown;
    try { JSON.parse(`${SECRET} is not json`); } catch (e) { parse = e; }
    const r = redactedError(parse);
    expect(r.message).toMatch(/^SyntaxError \(\d+ chars\)$/);
    expect(r.stack).not.toContain(SECRET);
    expect(r.stack).toContain("diag-op.test");
    const api500 = Object.assign(new Error(`failed: ${SECRET}`), { status: 429 });
    expect(redactedError(api500).message).toMatch(/^Error status 429 \(\d+ chars\)$/);
    expect(redactedError("plain string").message).toBe("string (12 chars)");
  });

  it("an Anthropic error keeps its status and type, not its message", () => {
    const e = Object.assign(new Error(`429 ${SECRET}`), { status: 429, type: "rate_limit_error" });
    expect(redactedError(e).message).toMatch(/^Error status 429 rate_limit_error \(\d+ chars\)$/);
    expect(recordableError(e).message).toMatch(/^Error status 429 rate_limit_error/);
  });

  it("a D1 error stays readable, even when it came from a model step", () => {
    const e = new Error("D1_ERROR: no such column: x: SQLITE_ERROR");
    expect(redactedError(e)).toBe(e);
    expect(recordableError(e, true)).toBe(e);
  });

  it("recordableError: other errors stay readable unless they came from the model or are a parse or schema error", () => {
    const plain = new Error("lock table missing");
    expect(recordableError(plain)).toBe(plain);
    expect(recordableError(plain, true).message).toMatch(/^Error \(\d+ chars\)$/);
    let parse: unknown;
    try { JSON.parse(SECRET); } catch (e) { parse = e; }
    expect(recordableError(parse).message).toMatch(/^SyntaxError \(\d+ chars\)$/);
    expect(recordableError(z.string().safeParse(1).error).message).toMatch(/^ZodError \(\d+ chars\)$/);
  });
});

describe("pdf.render through the route", () => {
  const BROWSER = { BROWSER: {} as Fetcher };

  it("a failure: the op row and the request row share one id and both hold the error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    pdfDeps.htmlToPdf = async () => { throw new Error("the page crashed"); };
    const r = await through("/pdf?lang=ja", {}, BROWSER);
    expect(r.status).toBe(502);
    const body = await r.json() as any;
    expect(body.error).toBe("pdf failed");
    const all = await rows();
    expect(new Set(all.map((x) => x.id))).toEqual(new Set([body.diag_id]));
    expect(all.map((x) => `${x.kind}/${x.outcome}`).sort()).toEqual(["op/fail", "op/started", "request/fail"]);
    const op = all.find((x) => x.kind === "op" && x.outcome === "fail");
    const req = all.find((x) => x.kind === "request");
    expect(op.name).toBe("pdf.render");
    expect(JSON.parse(op.context)).toMatchObject({ week: WEEK, lang: "ja" });
    expect(op.error).toContain("the page crashed");
    expect(req).toMatchObject({ name: "GET /api/reports/:week/pdf", status: 502 });
    expect(req.error).toContain("the page crashed");
  });

  it("the [pdf] render failed log stays", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    pdfDeps.htmlToPdf = async () => { throw new Error("the page crashed"); };
    await through("/pdf", {}, BROWSER);
    expect(log.mock.calls.map((c) => c.join(" ")).join("\n")).toContain("[pdf] render failed: Error: the page crashed");
  });

  it("PdfBusy: 503 with Retry-After still, outcome fail with busy:true", async () => {
    pdfDeps.htmlToPdf = async () => { throw new PdfBusy(20); };
    const r = await through("/pdf", {}, BROWSER);
    expect(r.status).toBe(503);
    expect(r.headers.get("Retry-After")).toBe("20");
    expect(await r.json()).toMatchObject({ error: "pdf busy", retry_after: 20 });
    const all = await rows();
    const op = all.find((x) => x.kind === "op" && x.outcome === "fail");
    expect(JSON.parse(op.context)).toMatchObject({ busy: true, retry_after: 20 });
    expect(all.find((x) => x.kind === "request").error).toContain("busy");
  });

  it("no browser binding: the 503 row says why", async () => {
    expect((await through("/pdf")).status).toBe(503);
    expect((await rows())[0]).toMatchObject({ kind: "request", status: 503, error: "pdf unavailable" });
  });

  it("PdfBusy on the daily quota records retry_after 3600, so it can be told from the rate limit", async () => {
    pdfDeps.htmlToPdf = async () => { throw new PdfBusy(3600); };
    await through("/pdf", {}, BROWSER);
    const op = (await rows()).find((x) => x.kind === "op" && x.outcome === "fail");
    expect(JSON.parse(op.context)).toMatchObject({ busy: true, retry_after: 3600 });
  });

  it("a success writes started and ok, and hands the renderer its op", async () => {
    let got: unknown;
    pdfDeps.htmlToPdf = async (_b, _h, op) => {
      got = op;
      return { pdf: new TextEncoder().encode("%PDF"), fit: { over: false, steps: [], fonts: [] } };
    };
    const r = await through("/pdf", {}, BROWSER);
    expect(r.status).toBe(200);
    expect(got).toBeDefined();
    expect((await rows()).map((x) => `${x.name}/${x.outcome}`).sort()).toEqual(["pdf.render/ok", "pdf.render/started"]);
  });

  it("works on the sub-app alone, where no middleware set an id", async () => {
    pdfDeps.htmlToPdf = async () => ({ pdf: new TextEncoder().encode("%PDF"), fit: { over: false, steps: [], fonts: [] } });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await reports.request(`/${WEEK}/pdf`, {}, { DB, BROWSER: {} } as any);
    expect(r.status).toBe(200);
    expect(quiet).not.toHaveBeenCalled();
  });
});

describe("htmlToPdf steps", () => {
  type Handler = (r: { url(): string }) => void;
  function fakeBrowser(over: { setContent?: (h: Record<string, Handler>) => Promise<void>; fit?: unknown } = {}) {
    const handlers: Record<string, Handler> = {};
    const setContent = vi.fn(async (_c: string, _o: unknown) => { await over.setContent?.(handlers); });
    const page = {
      on: (ev: string, fn: Handler) => { handlers[ev] = fn; },
      setContent,
      evaluate: async () => ("fit" in over ? over.fit : { over: false, steps: ["tight"], fonts: ["F"] }),
      pdf: async () => new TextEncoder().encode("%PDF"),
    };
    const browser = { newPage: async () => page, close: async () => {} };
    vi.spyOn(puppeteer, "launch").mockResolvedValue(browser as any);
    return { setContent };
  }
  const run = (html: string) => {
    const { ctx, flush } = fakeCtx();
    const go = () => withOp(E, (p) => ctx.waitUntil(p), { id: "PDF01", name: "pdf.render" }, (op) => htmlToPdf({} as Fetcher, html, op));
    return { go, flush };
  };

  it("times the five fixed steps and notes the context; load waits for load", async () => {
    const { setContent } = fakeBrowser();
    const { go, flush } = run("<html>no link</html>");
    await go();
    await flush();
    const [r] = await rows();
    expect(Object.keys(JSON.parse(r.steps)).sort()).toEqual(["fit", "fonts", "launch", "load", "print"]);
    expect(JSON.parse(r.context)).toEqual({ fonts_embedded: true, fit_step: ["tight"], still_loading: [] });
    expect(setContent.mock.calls[0][1]).toMatchObject({ waitUntil: "load" });
  });

  it("fonts_embedded is false while the HTML still fetches fonts.gstatic.com", async () => {
    fakeBrowser();
    const { go, flush } = run(`<style>@font-face{src:url(https://fonts.gstatic.com/x.woff2)}</style>`);
    await go();
    await flush();
    expect(JSON.parse((await rows())[0].context).fonts_embedded).toBe(false);
  });

  it("a stuck load: fail at the load step, still_loading names the file, the query string goes", async () => {
    fakeBrowser({ setContent: async (h) => {
      h.request({ url: () => "https://fonts.gstatic.com/stuck.woff2?secret=1" });
      throw new Error("Navigation timeout");
    } });
    const { go, flush } = run("<html></html>");
    await expect(go()).rejects.toThrow("Navigation timeout");
    await flush();
    const [r] = await rows();
    const ctx = JSON.parse(r.context);
    expect(r.outcome).toBe("fail");
    expect(ctx.failed_step).toBe("load");
    expect(ctx.still_loading).toEqual(["https://fonts.gstatic.com/stuck.woff2"]);
    expect(Object.keys(JSON.parse(r.steps))).not.toContain("print");
  });

  it("many long URLs still loading cannot push week, lang and failed_step out of the context", async () => {
    fakeBrowser({ setContent: async (h) => {
      for (let i = 0; i < 12; i++) h.request({ url: () => `https://fonts.gstatic.com/${i}/${"x".repeat(2000)}` });
      throw new Error("Navigation timeout");
    } });
    const { ctx, flush } = fakeCtx();
    await expect(withOp(E, (p) => ctx.waitUntil(p), { id: "PDF02", name: "pdf.render", context: { week: WEEK, lang: "ja" } },
      (op) => htmlToPdf({} as Fetcher, "<html></html>", op))).rejects.toThrow();
    await flush();
    const c = JSON.parse((await rows())[0].context);
    expect(c).toMatchObject({ week: WEEK, lang: "ja", failed_step: "load" });
    expect(c.still_loading).toHaveLength(10);
    for (const u of c.still_loading) expect(u.length).toBeLessThanOrEqual(150);
  });

  it("__fit missing fails at the fit step", async () => {
    fakeBrowser({ fit: null });
    const { go, flush } = run("<html></html>");
    await expect(go()).rejects.toThrow("__fit missing");
    await flush();
    expect(JSON.parse((await rows())[0].context).failed_step).toBe("fit");
  });

  it("a refused launch is still PdfBusy, recorded at the launch step", async () => {
    vi.spyOn(puppeteer, "launch").mockRejectedValue(new Error("code: 429: Rate limit exceeded"));
    const { go, flush } = run("<html></html>");
    await expect(go()).rejects.toBeInstanceOf(PdfBusy);
    await flush();
    expect(JSON.parse((await rows())[0].context).failed_step).toBe("launch");
  });

  it("still runs with no op at all", async () => {
    fakeBrowser();
    const { pdf, fit } = await htmlToPdf({} as Fetcher, "<html></html>");
    expect(pdf.length).toBeGreaterThan(0);
    expect(fit.steps).toEqual(["tight"]);
    expect(await rows()).toEqual([]);
  });
});

describe("compose.generate", () => {
  const gen = () => through("/pdf/compose/generate", { method: "POST" }, { ANTHROPIC_API_KEY: "k" } as Partial<Env>);
  const lang = (t: string, d: string) => ({ lines: [{ id: "A", text: t }], other: [], days: [{ date: "2026-09-28", lines: [d] }] });
  const GOOD = { ja: lang("直した", "帳票修正を直した"), zh: lang("改好", "改好帳票修正"), en: lang("fixed", "Fixed 帳票修正") };
  let log: { mock: { calls: unknown[][] } };
  beforeEach(async () => {
    await seedWeek();
    await DB.prepare("INSERT INTO pdf_compose (week, items, updated_at) VALUES (?1, ?2, 't')").bind(WEEK, JSON.stringify([{ id: "A", mode: "show" }])).run();
    log = vi.spyOn(console, "error").mockImplementation(() => {}) as unknown as typeof log;
  });

  it("no model client: the 503 row says why", async () => {
    composeDeps.client = () => null;
    expect((await gen()).status).toBe(503);
    expect((await rows())[0]).toMatchObject({ status: 503, error: "generation unavailable" });
  });

  it("a success: started and ok, with week, model and the steps", async () => {
    composeDeps.client = () => fakeAnthropic(() => GOOD);
    const r = await gen();
    expect(r.status).toBe(200);
    const all = await named("compose.generate");
    expect(all.map((x) => x.outcome).sort()).toEqual(["ok", "started"]);
    const ok = all.find((x) => x.outcome === "ok");
    expect(JSON.parse(ok.context)).toMatchObject({ week: WEEK, model: expect.any(String) });
    expect(Object.keys(JSON.parse(ok.steps))).toEqual(["prepare", "model", "store"]);
  });

  it("an unparseable reply: reason stays in the response, no row holds the reply", async () => {
    composeDeps.client = () => fakeAnthropic(() => rawReply(`${SECRET} oops`));
    const r = await gen();
    expect(r.status).toBe(502);
    const body = await r.json() as any;
    expect(body.error).toBe("generate failed");
    expect(body.reason).toBe(`SyntaxError: ${(() => { try { JSON.parse(`${SECRET} oops`); } catch (e) { return (e as Error).message; } })()}`.slice(0, 200));
    expect(body.reason).toContain(SECRET);
    const all = await rows();
    expect(all.map((x) => `${x.kind}/${x.outcome}`).sort()).toEqual(["op/fail", "op/started", "request/fail"]);
    for (const x of all) expect(stored(x)).not.toContain(SECRET);
    for (const x of all.filter((y) => y.outcome === "fail")) expect(x.error).toMatch(/SyntaxError \(\d+ chars\)/);
    const op = all.find((x) => x.kind === "op" && x.outcome === "fail");
    expect(JSON.parse(op.context).failed_step).toBe("model");
    expect(new Set(all.map((x) => x.id))).toEqual(new Set([body.diag_id]));
  });

  /** The real DB, except that a statement holding `match` throws `message` when prepared. */
  const failing = (match: string, message: string) => new Proxy(DB, { get(t, k) {
    if (k !== "prepare") return (t as any)[k]?.bind?.(t) ?? (t as any)[k];
    return (sql: string) => { if (sql.includes(match)) throw new Error(message); return t.prepare(sql); };
  } });
  const genOn = (db: D1Database) => through("/pdf/compose/generate", { method: "POST" }, { DB: db, ANTHROPIC_API_KEY: "k" } as Partial<Env>);

  it("a D1 failure in store is recorded and logged as text, at the store step", async () => {
    composeDeps.client = () => fakeAnthropic(() => GOOD);
    const message = "D1_ERROR: no such column: gen_model: SQLITE_ERROR";
    expect((await genOn(failing("SET text = ?2", message))).status).toBe(502);
    const all = (await rows()).filter((x) => x.outcome === "fail");
    expect(all.map((x) => x.kind).sort()).toEqual(["op", "request"]);
    for (const x of all) expect(x.error).toContain(message);
    expect(JSON.parse(all.find((x) => x.kind === "op").context).failed_step).toBe("store");
    expect(log.mock.calls.map((c) => c.join(" ")).join("\n")).toContain(message);
  });

  it("any failure in store is text, D1_ prefix or not", async () => {
    composeDeps.client = () => fakeAnthropic(() => GOOD);
    await genOn(failing("SET text = ?2", "the lock table went away"));
    expect((await named("compose.generate")).find((x) => x.outcome === "fail").error).toContain("the lock table went away");
  });

  it("a failure in prepare is recorded as text, at the prepare step", async () => {
    composeDeps.client = () => fakeAnthropic(() => GOOD);
    const r = await genOn(failing("FROM translations", "names could not be read"));
    expect(r.status).toBe(502);
    const op = (await named("compose.generate")).find((x) => x.outcome === "fail");
    expect(op.error).toContain("names could not be read");
    expect(JSON.parse(op.context).failed_step).toBe("prepare");
  });

  it("an Anthropic API error: status and type recorded, its message not; the response reason as before", async () => {
    composeDeps.client = () => fakeAnthropic(() => new Response(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: SECRET } }),
      { status: 429, headers: { "content-type": "application/json" } }));
    const r = await gen();
    expect(r.status).toBe(502);
    expect((await r.json() as any).reason).toContain(SECRET);
    const all = (await rows()).filter((x) => x.outcome === "fail");
    expect(all).toHaveLength(2);
    for (const x of all) {
      expect(x.error).toContain("status 429 rate_limit_error");
      expect(stored(x)).not.toContain(SECRET);
    }
  });

  it("the Worker log of that failure does not hold the reply either", async () => {
    composeDeps.client = () => fakeAnthropic(() => rawReply(`${SECRET} oops`));
    await gen();
    const text = log.mock.calls.map((c) => c.map((x) => (x instanceof Error ? x.stack : String(x))).join(" ")).join("\n");
    expect(text).toContain("[compose] generate failed");
    expect(text).not.toContain(SECRET);
  });

  it("a reply failing the check twice is a recorded fail with the reason's category, and the response is unchanged", async () => {
    const empty = { ...GOOD, ja: lang("", "帳票修正を直した") };
    composeDeps.client = () => fakeAnthropic(() => empty);
    const r = await gen();
    expect(r.status).toBe(502);
    expect(await r.json()).toMatchObject({ error: "generate failed", reason: "empty:ja:A" });
    const op = (await named("compose.generate")).find((x) => x.outcome === "fail");
    expect(op.error).toMatch(/empty/);
    expect(op.error).not.toContain("empty:ja:A");
    expect(Object.keys(JSON.parse(op.steps))).toEqual(["prepare", "model", "retry"]);
  });

  it("hidden leak: 500 as before, recorded fail, no row holds the 案件 name; the log neither", async () => {
    await task("H", "機密案件名");
    await api("/api/ingest/sessions", { method: "POST", body: JSON.stringify({ machine: "m", sessions: [session("S2", "2026-09-29T01:00:00Z", "A"), session("S3", "2026-09-29T03:00:00Z", "H")] }) });
    await DB.prepare("UPDATE pdf_compose SET items = ?2 WHERE week = ?1").bind(WEEK, JSON.stringify([{ id: "A", mode: "show" }, { id: "H", mode: "hide" }])).run();
    await DB.batch([
      DB.prepare("INSERT INTO day_plans (date, started_at, updated_at) VALUES ('2026-09-29', 'x', 'u')"),
      DB.prepare("INSERT INTO day_plan_items (id, date, text, detail, sort, ai_evidence, updated_at) VALUES ('P1', '2026-09-29', '機密案件名の件を確認', '', 0, '[]', 'u')"),
    ]);
    const calls: string[] = [];
    composeDeps.client = () => fakeAnthropic(() => GOOD, calls);
    const r = await gen();
    expect(r.status).toBe(500);
    expect(await r.json()).toMatchObject({ error: "hidden leak" });
    expect(calls).toEqual([]);
    const all = await rows();
    expect(all.map((x) => `${x.kind}/${x.outcome}`).sort()).toEqual(["op/fail", "op/started", "request/fail"]);
    for (const x of all) expect(stored(x)).not.toContain("機密案件名");
    for (const x of all.filter((y) => y.outcome === "fail")) expect(x.error).toMatch(/hidden leak \(\d+ chars\)/);
    expect(log.mock.calls.map((c) => c.join(" ")).join("\n")).not.toContain("機密案件名");
  });

  it("a takeover of the lock is not a failure: 409, ok row noting it", async () => {
    composeDeps.client = () => fakeAnthropic(async () => {
      await DB.prepare("UPDATE pdf_compose SET generating_at = ?2 WHERE week = ?1").bind(WEEK, "2099-01-01T00:00:00.000Z").run();
      return GOOD;
    });
    expect((await gen()).status).toBe(409);
    const ok = (await named("compose.generate")).find((x) => x.outcome === "ok");
    expect(JSON.parse(ok.context)).toMatchObject({ lost_lock: true });
  });
});

describe("digest.refresh", () => {
  const ON = { DB, DIGESTS_AUTO: "on" } as unknown as Env;
  const good = () => fakeAnthropic(() => ({ lines: ["■ 帳票：直した。"], pdf_lines: ["直した"], oneliner: "帳票を直した。" }));
  beforeEach(seedWeek);

  it("a reply that does not parse: the thrown text holds only the category and length, and the row is clean", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await refreshDigests(ON, WEEK, { client: fakeAnthropic(() => rawReply(`${SECRET} nope`)) });
    expect(r).toEqual({ generated: 0, skipped: 0, failed: 1 });
    const text = log.mock.calls.map((c) => c.map((x: unknown) => (x instanceof Error ? x.stack : String(x))).join(" ")).join("\n");
    expect(text).toContain("digest reply unusable: SyntaxError");
    expect(text).not.toContain(SECRET);
    const [row] = await named("digest.refresh");
    expect(row).toMatchObject({ kind: "op", outcome: "fail" });
    expect(row.error).toMatch(/digest reply unusable: SyntaxError \(reply \d+ chars\)/);
    expect(stored(row)).not.toContain(SECRET);
    expect(JSON.parse(row.context)).toEqual({ week: WEEK, generated: 0, skipped: 0, failed: 1 });
  });

  it("a reply of the wrong shape: same", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await refreshDigests(ON, WEEK, { client: fakeAnthropic(() => ({ lines: SECRET })) });
    const [row] = await named("digest.refresh");
    expect(row.error).toMatch(/digest reply unusable: ZodError/);
    expect(stored(row)).not.toContain(SECRET);
  });

  it("an API failure records status and type, not the message", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await refreshDigests(ON, WEEK, { client: fakeAnthropic(() => new Response(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: SECRET } }),
      { status: 529, headers: { "content-type": "application/json" } })) });
    const [row] = await named("digest.refresh");
    expect(row.error).toContain("status 529 overloaded_error");
    expect(stored(row)).not.toContain(SECRET);
  });

  it("work done: one ok row with the counts", async () => {
    const r = await refreshDigests(ON, WEEK, { client: good() });
    expect(r.generated).toBe(2);
    const all = await named("digest.refresh");
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ outcome: "ok" });
    expect(JSON.parse(all[0].context)).toEqual({ week: WEEK, generated: 2, skipped: 0, failed: 0 });
  });

  it("nothing to do: no row", async () => {
    await refreshDigests(ON, WEEK, { client: good() });
    await DB.prepare("DELETE FROM diag_events").run();
    resetDiagLimits();
    const r = await refreshDigests(ON, WEEK, { client: good() });
    expect(r).toEqual({ generated: 0, skipped: 2, failed: 0 });
    expect(await rows()).toEqual([]);
  });

  it("DIGESTS_AUTO=off writes nothing; neither does no key", async () => {
    await refreshDigests({ DB, DIGESTS_AUTO: "off" } as unknown as Env, WEEK, { client: good() });
    await refreshDigests(ON, WEEK);
    expect(await rows()).toEqual([]);
  });

  it("a refresh that throws: fail row, error rethrown", async () => {
    const broken = { ...ON, DB: new Proxy(DB, { get(t, k) { return k === "batch" ? () => { throw new Error("d1 down"); } : (t as any)[k]?.bind?.(t) ?? (t as any)[k]; } }) } as Env;
    await expect(refreshDigests(broken, WEEK, { client: good() })).rejects.toThrow("d1 down");
    const [row] = await named("digest.refresh");
    expect(row).toMatchObject({ outcome: "fail" });
    expect(row.error).toContain("d1 down");
  });

  it("the cron gives one run one id, across both weeks", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-29T12:02:00Z"));
    const { ctx, flush } = fakeCtx();
    const quiet = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    // No key means no generation, so a failure is forced by an API that refuses: the client is built from the key.
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response("{}", { status: 500 })) as typeof fetch;
    try {
      await scheduled({ cron: DIGEST_CRON } as ScheduledController, { ...ON, ANTHROPIC_API_KEY: "k" } as Env, ctx);
      await flush();
    } finally {
      globalThis.fetch = realFetch;
      vi.useRealTimers();
      quiet.mockRestore();
    }
    const all = await named("digest.refresh");
    expect(all.length).toBeGreaterThan(0);
    expect(new Set(all.map((x) => x.id)).size).toBe(1);
  }, 30_000);
});

describe("translate.sweep", () => {
  const run = async (client: ReturnType<typeof fakeAnthropic>) => {
    const { ctx, flush } = fakeCtx();
    const out = await sweepAndRecord(E, { client }, (p) => ctx.waitUntil(p));
    await flush();
    return out;
  };
  const OK = { source: "ja", zh: "中", ja: "日", en: "en", polished: "日" };

  it("nothing processed: no row", async () => {
    expect((await run(fakeAnthropic(() => OK))).done).toBe(0);
    expect(await named("translate.sweep")).toEqual([]);
  });

  it("items processed: an ok row of numbers", async () => {
    await task("T1", "翻訳する案件");
    const out = await run(fakeAnthropic(() => OK));
    expect(out.done).toBeGreaterThan(0);
    const [row] = await named("translate.sweep");
    expect(row).toMatchObject({ kind: "op", outcome: "ok" });
    expect(JSON.parse(row.context)).toEqual({ done: out.done, failed: 0, stopped: false });
    expect(stored(row)).not.toContain("翻訳する案件");
  });

  it("a failure: a fail row with numbers, no text from the reply or the source", async () => {
    await task("T1", "翻訳する案件");
    await run(fakeAnthropic(() => rawReply(`${SECRET} nope`)));
    const [row] = await named("translate.sweep");
    expect(row).toMatchObject({ outcome: "fail" });
    expect(JSON.parse(row.context).failed).toBeGreaterThan(0);
    expect(stored(row)).not.toContain(SECRET);
    expect(stored(row)).not.toContain("翻訳する案件");
  });

  it("a format refusal: errors carry entity, field, class, format and stop_reason; one-line error; no reply text", async () => {
    await task("T1", "翻訳する案件");
    const refusal = () => new Response(JSON.stringify({
      id: "m", type: "message", role: "assistant", model: "x", content: [{ type: "text", text: `${SECRET} cannot` }],
      stop_reason: "refusal", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }),
      { status: 200, headers: { "content-type": "application/json" } });
    await run(fakeAnthropic(refusal));
    const [row] = await named("translate.sweep");
    const ctx = JSON.parse(row.context);
    expect(ctx.errors.length).toBeGreaterThan(0);
    expect(ctx.errors.length).toBeLessThanOrEqual(3);
    expect(ctx.errors[0]).toEqual({ entity: "task", field: expect.any(String), class: "TranslateFormatError", format: true, stop_reason: "refusal" });
    expect(row.error).toBe(`TranslateFormatError stop_reason=refusal task.${ctx.errors[0].field}`);
    expect(stored(row)).not.toContain(SECRET);
    expect(stored(row)).not.toContain("翻訳する案件");
    expect(stored(row)).not.toContain("T1");
  });

  it("the fifth refusal of a text: gave_up in the entry and the one-line summary, no text or id", async () => {
    await task("T1", "翻訳する案件");
    const refusal = () => new Response(JSON.stringify({
      id: "m", type: "message", role: "assistant", model: "x", content: [{ type: "text", text: `${SECRET} cannot` }],
      stop_reason: "refusal", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }),
      { status: 200, headers: { "content-type": "application/json" } });
    await E.DB.prepare(`INSERT INTO translations (entity, entity_id, field, failed_text, attempts, next_try_at, last_error, updated_at)
      VALUES ('task', 'T1', 'title', '翻訳する案件', 4, NULL, 'x', 'u')`).run();
    await run(fakeAnthropic(refusal));
    const [row] = await named("translate.sweep");
    const ctx = JSON.parse(row.context);
    expect(ctx.errors[0]).toEqual({ entity: "task", field: "title", class: "TranslateFormatError", format: true, stop_reason: "refusal", gave_up: true });
    expect(row.error).toBe("TranslateFormatError stop_reason=refusal gave_up task.title");
    expect(stored(row)).not.toContain(SECRET);
    expect(stored(row)).not.toContain("翻訳する案件");
    expect(stored(row)).not.toContain("T1");
  });

  it("an API error 429: class and status only, not its message", async () => {
    await task("T1", "翻訳する案件");
    await run(fakeAnthropic(() => new Response(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: SECRET } }),
      { status: 429, headers: { "content-type": "application/json" } })));
    const [row] = await named("translate.sweep");
    const [e] = JSON.parse(row.context).errors;
    expect(e).toMatchObject({ entity: "task", class: "RateLimitError", status: 429 });
    expect(e.format).toBeUndefined();
    expect(row.error).toMatch(/^RateLimitError status=429 task\./);
    expect(stored(row)).not.toContain(SECRET);
  });

  it("no failure: no errors key and no error text", async () => {
    await task("T1", "翻訳する案件");
    await run(fakeAnthropic(() => OK));
    const [row] = await named("translate.sweep");
    expect(JSON.parse(row.context)).not.toHaveProperty("errors");
    expect(row.error ?? null).toBeNull();
  });

  it("a sweep that throws: fail row, class and length only, error rethrown", async () => {
    const broken = { prepare: () => { throw new Error(`sql with ${SECRET}`); } } as unknown as D1Database;
    const writes: unknown[] = [];
    // The row itself cannot land on the broken DB, so the write is watched through a DB that only fails the reads.
    const db = new Proxy(DB, { get(t, k) {
      if (k !== "prepare") return (t as any)[k]?.bind?.(t) ?? (t as any)[k];
      return (sql: string) => { if (sql.includes("diag_events")) { writes.push(sql); return t.prepare(sql); } return broken.prepare(sql); };
    } });
    await expect(sweepAndRecord({ DB: db, ANTHROPIC_API_KEY: "k" } as Env, {}, undefined)).rejects.toThrow(SECRET);
    await vi.waitFor(async () => expect(await named("translate.sweep")).toHaveLength(1));
    const [row] = await named("translate.sweep");
    expect(row).toMatchObject({ outcome: "fail" });
    expect(row.error).toMatch(/^Error \(\d+ chars\)$/);
    expect(stored(row)).not.toContain(SECRET);
    expect(writes).toHaveLength(1);
  });

  it("a sweep thrown by D1 keeps the D1 text", async () => {
    const db = new Proxy(DB, { get(t, k) {
      if (k !== "prepare") return (t as any)[k]?.bind?.(t) ?? (t as any)[k];
      return (sql: string) => { if (sql.includes("diag_events")) return t.prepare(sql); throw new Error("D1_ERROR: too many queries"); };
    } });
    await expect(sweepAndRecord({ DB: db, ANTHROPIC_API_KEY: "k" } as Env, {}, undefined)).rejects.toThrow();
    await vi.waitFor(async () => expect(await named("translate.sweep")).toHaveLength(1));
    expect((await named("translate.sweep"))[0].error).toContain("D1_ERROR: too many queries");
  });

  it("the cron's cleanup round asks for one item fewer: prune and the row stay inside the 50 D1 queries", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    for (let i = 0; i < SWEEP_LIMIT + 2; i++) await task(`T${i}`, `案件${i}`);
    let calls = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => { calls++; return new Response(JSON.stringify({
      id: "m", type: "message", role: "assistant", model: "x", content: [{ type: "text", text: JSON.stringify(OK) }],
      stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
    }), { status: 200, headers: { "content-type": "application/json" } }); }) as typeof fetch;
    const cron = async (iso: string) => {
      calls = 0;
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(iso));
      const { ctx, flush } = fakeCtx();
      await scheduled({ cron: "*/5 * * * *" } as ScheduledController, { DB, ANTHROPIC_API_KEY: "k" } as unknown as Env, ctx);
      await flush();
      vi.useRealTimers();
      return calls;
    };
    try {
      expect(await cron("2026-11-02T03:02:00Z")).toBe(SWEEP_LIMIT - 1);
      await DB.prepare("DELETE FROM translations").run();
      expect(await cron("2026-11-02T03:12:00Z")).toBe(SWEEP_LIMIT);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
