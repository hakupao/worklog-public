// server/test/diag.test.ts
import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scheduled } from "../src/cron";
import { deferOf, diagDeps, newDiagId, pruneDiag, recordEvent, resetDiagLimits, scrub } from "../src/diag/events";
import { diagMiddleware, diagOnError, noteDiagError } from "../src/diag/middleware";
import type { AppEnv, Env } from "../src/env";
import { diag } from "../src/routes/diag";
import cfg from "../wrangler.jsonc?raw";
import { api, rawFetch } from "./helpers";

const DB = (env as any).DB as D1Database;
const realNow = diagDeps.now;
const rows = async () => (await DB.prepare("SELECT * FROM diag_events ORDER BY seq").all<any>()).results;

/** A real ExecutionContext stand-in: flush() waits for everything handed to waitUntil. */
function fakeCtx() {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => { pending.push(p); }, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
  return { ctx, flush: () => Promise.all(pending) };
}

function testApp() {
  const app = new Hono<AppEnv>();
  app.use("/api/*", diagMiddleware);
  app.onError(diagOnError);
  app.get("/api/noted/:week", (c) => {
    noteDiagError(c, new Error("browser refused"));
    return c.json({ error: "pdf failed", retry_after: 20 }, 502, { "Retry-After": "20" });
  });
  app.get("/api/throws", () => { throw new Error("kaboom at /Users/alice/x.ts"); });
  app.get("/api/throws-parse", () => JSON.parse("SECRET-BODY not json"));
  app.get("/api/throws-string", () => { throw "not an Error"; });
  app.get("/api/html", (c) => c.html("<h1>bad</h1>", 500));
  app.get("/api/array", (c) => c.json([1, 2], 500));
  app.get("/api/bytes", () => new Response(new Uint8Array([1, 2, 3]), { status: 503, headers: { "Content-Type": "application/pdf" } }));
  app.get("/api/immutable", () => Response.redirect("http://x.test/", 302));
  app.get("/api/conflict", (c) => c.json({ error: "generating" }, 409));
  app.get("/api/ok", (c) => c.json({ ok: true }));
  app.get("/api/reports/:week/pdf", (c) => c.json({ ok: true }));
  app.post("/api/reports/:week/pdf/compose/generate", (c) => c.json({ ok: true }));
  app.get("/api/diag/boom", (c) => c.json({ error: "x" }, 500));
  return app;
}

async function call(path: string, init: RequestInit = {}, e: Partial<Env> = {}) {
  const { ctx, flush } = fakeCtx();
  const r = await testApp().fetch(new Request("http://t.test" + path, init), { DB, ...e } as Env, ctx);
  await flush();
  return r;
}

/** Makes one request take `ms` as far as the middleware's clock can tell. */
function clockStep(ms: number) {
  let n = 0;
  diagDeps.now = () => 1_800_000_000_000 + (n++ === 0 ? 0 : ms);
}

beforeEach(async () => {
  await DB.prepare("DELETE FROM diag_events").run();
  resetDiagLimits();
  diagDeps.now = realNow;
});
afterEach(() => { diagDeps.now = realNow; vi.useRealTimers(); });

describe("newDiagId", () => {
  it("is 5 upper-case Crockford base32 characters", () => {
    for (let i = 0; i < 200; i++) expect(newDiagId()).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}$/);
  });
});

describe("scrub", () => {
  it("drops URL query strings", () => {
    expect(scrub("GET https://x.test/a/b?token=abc&y=1 failed", 100)).toBe("GET https://x.test/a/b failed");
    expect(scrub("https://x.test?secret=1", 100)).toBe("https://x.test");
    expect(scrub("fetch /api/x?q=hello world", 100)).toBe("fetch /api/x world");
  });
  it("drops bearer tokens and JWT-looking strings", () => {
    const out = scrub("Authorization: Bearer abc.def-123 jwt eyJhbGciOi.eyJzdWIi.c2ln end", 200);
    expect(out).not.toContain("abc.def-123");
    expect(out).not.toContain("eyJ");
    expect(out).toContain("end");
  });
  it("drops the user name from home directories", () => {
    for (const s of ["/Users/alice/p/x.ts", "/home/alice/p/x.ts", "C:\\Users\\alice\\p\\x.ts", "c:/Users/alice/p/x.ts", "file:///Users/alice/p"]) {
      const out = scrub(s, 100);
      expect(out, s).not.toContain("alice");
      expect(out, s).toContain("p");
    }
  });
  it("drops URL fragments", () => {
    expect(scrub("open https://x.test/a#secret-part now", 100)).toBe("open https://x.test/a now");
    expect(scrub("https://x.test#frag", 100)).toBe("https://x.test");
    expect(scrub("page /a/b#frag end", 100)).toBe("page /a/b end");
    expect(scrub("issue #12 stays", 100)).toBe("issue #12 stays");
  });
  it("drops API keys", () => {
    expect(scrub("key sk-ant-api03-AbC_d-9 rejected", 100)).toBe("key [key] rejected");
    for (const s of ["x-api-key: abc123", "X-Api-Key:abc123", 'x-api-key="abc123"', '"x-api-key": "abc123"']) {
      const out = scrub(`sent ${s} end`, 100);
      expect(out, s).not.toContain("abc123");
      expect(out, s).toContain("end");
    }
  });
  it("drops a home-directory user name with a space, up to the next separator", () => {
    expect(scrub("/Users/John Smith/p/x.ts", 100)).toBe("~/p/x.ts");
    expect(scrub("/home/John Smith/p/x.ts", 100)).toBe("~/p/x.ts");
    expect(scrub("C:\\Users\\John Smith\\p\\x.ts", 100)).toBe("~\\p\\x.ts");
    expect(scrub("c:/Users/John Smith/p", 100)).toBe("~/p");
    expect(scrub("at f (/Users/John Smith/p/x.ts:1:2)", 100)).toBe("at f (~/p/x.ts:1:2)");
  });
  it("a bare home path keeps the words after it, and a stack keeps its lines", () => {
    expect(scrub("cannot read /Users/alice today", 100)).toBe("cannot read ~ today");
    expect(scrub("at /Users/alice\nat /Users/bob/x", 100)).toBe("at ~\nat ~/x");
  });
  it("truncates after cleaning", () => {
    expect(scrub("x".repeat(50), 10)).toBe("x".repeat(10));
    expect(scrub("eyJaaaaaaaaaaaaaaaaaaaaaaaaaaaa tail", 4).length).toBeLessThanOrEqual(4);
  });
});

describe("diagMiddleware: 5xx", () => {
  it("records a caught 502 with the noted error, keeps the fields, adds diag_id and the header", async () => {
    const r = await call("/api/noted/2026-W40?token=SECRET", { headers: { Authorization: "Bearer SECRETTOKEN", Cookie: "c=SECRETCOOKIE" } });
    expect(r.status).toBe(502);
    expect(r.headers.get("Retry-After")).toBe("20");
    const body = await r.json() as any;
    const id = r.headers.get("X-Diag-Id")!;
    expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}$/);
    expect(body).toEqual({ error: "pdf failed", retry_after: 20, diag_id: id });
    const [row, ...rest] = await rows();
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ id, kind: "request", outcome: "fail", status: 502, name: "GET /api/noted/:week", version: "unknown" });
    expect(row.error).toContain("browser refused");
    expect(row.stack).toContain("Error");
    expect(JSON.parse(row.context)).toEqual({ week: "2026-W40" });
    expect(JSON.stringify(row)).not.toContain("SECRET");
  });

  it("the version comes from the binding when there is one", async () => {
    await call("/api/noted/2026-W40", {}, { CF_VERSION_METADATA: { id: "ver-1" } });
    expect((await rows())[0].version).toBe("ver-1");
  });

  it("does not record the request body", async () => {
    const app = new Hono<AppEnv>();
    app.use("/api/*", diagMiddleware);
    app.post("/api/x", async (c) => { await c.req.text(); return c.json({ error: "x" }, 500); });
    const { ctx, flush } = fakeCtx();
    await app.fetch(new Request("http://t.test/api/x", { method: "POST", body: "SECRETBODY" }), { DB } as Env, ctx);
    await flush();
    const all = await rows();
    expect(all).toHaveLength(1);
    expect(JSON.stringify(all)).not.toContain("SECRETBODY");
  });

  it("an uncaught exception becomes a 500 with diag_id, recorded and scrubbed", async () => {
    const r = await call("/api/throws");
    expect(r.status).toBe(500);
    const body = await r.json() as any;
    expect(body.diag_id).toBe(r.headers.get("X-Diag-Id"));
    expect(body.error).toBe("internal error");
    expect(body.error).not.toContain("kaboom");
    const [row] = await rows();
    expect(row).toMatchObject({ id: body.diag_id, outcome: "fail", status: 500, name: "GET /api/throws" });
    expect(row.error).toContain("kaboom");
    expect(row.error + row.stack).not.toContain("alice");
  });

  it("a thrown non-Error is handled the same way", async () => {
    const r = await call("/api/throws-string");
    expect(r.status).toBe(500);
    const body = await r.json() as any;
    expect(body.diag_id).toBe(r.headers.get("X-Diag-Id"));
    expect((await rows())[0].error).toBe("not an Error");
  });

  it("a non-JSON 5xx only gets the header and keeps its bytes", async () => {
    const html = await call("/api/html");
    expect(await html.text()).toBe("<h1>bad</h1>");
    expect(html.headers.get("X-Diag-Id")).toMatch(/^.{5}$/);
    const bytes = await call("/api/bytes");
    expect(bytes.status).toBe(503);
    expect(bytes.headers.get("Content-Type")).toBe("application/pdf");
    expect(bytes.headers.get("X-Diag-Id")).toMatch(/^.{5}$/);
    expect([...new Uint8Array(await bytes.arrayBuffer())]).toEqual([1, 2, 3]);
    expect(await rows()).toHaveLength(2);
  });

  it("a JSON 5xx that is not an object only gets the header", async () => {
    const r = await call("/api/array");
    expect(await r.json()).toEqual([1, 2]);
    expect(r.headers.get("X-Diag-Id")).toMatch(/^.{5}$/);
  });
});

describe("diagMiddleware: what is not recorded", () => {
  it("404 and 409 are not recorded and carry no id", async () => {
    const a = await call("/api/nothing-here");
    const b = await call("/api/conflict");
    expect([a.status, b.status]).toEqual([404, 409]);
    expect(a.headers.get("X-Diag-Id")).toBeNull();
    expect(await b.json()).toEqual({ error: "generating" });
    expect(await rows()).toEqual([]);
  });
  it("a fast success is not recorded", async () => {
    const r = await call("/api/ok");
    expect(await r.json()).toEqual({ ok: true });
    expect(await rows()).toEqual([]);
  });
  it("/api/diag/* never records itself", async () => {
    const r = await call("/api/diag/boom");
    expect(r.status).toBe(500);
    expect(await rows()).toEqual([]);
  });
});

describe("diagMiddleware: slow requests", () => {
  it("default threshold is 5 s", async () => {
    clockStep(5001);
    const r = await call("/api/ok");
    expect(await r.json()).toEqual({ ok: true });
    expect(r.headers.get("X-Diag-Id")).toBeNull();
    expect(await rows()).toMatchObject([{ kind: "request", outcome: "slow", status: 200, ms: 5001, name: "GET /api/ok" }]);
    await DB.prepare("DELETE FROM diag_events").run();
    clockStep(4999);
    await call("/api/ok");
    expect(await rows()).toEqual([]);
  });
  it("PDF routes get 15 s", async () => {
    clockStep(14_000);
    await call("/api/reports/2026-W40/pdf");
    expect(await rows()).toEqual([]);
    clockStep(15_001);
    await call("/api/reports/2026-W40/pdf");
    expect(await rows()).toMatchObject([{ outcome: "slow", name: "GET /api/reports/:week/pdf" }]);
  });
  it("AI generation gets 60 s", async () => {
    clockStep(59_000);
    await call("/api/reports/2026-W40/pdf/compose/generate", { method: "POST" });
    expect(await rows()).toEqual([]);
    clockStep(60_001);
    await call("/api/reports/2026-W40/pdf/compose/generate", { method: "POST" });
    expect(await rows()).toMatchObject([{ outcome: "slow" }]);
  });
  it("a slow 4xx stays unrecorded", async () => {
    clockStep(9_000);
    await call("/api/conflict");
    expect(await rows()).toEqual([]);
  });
});

describe("rate limit", () => {
  it("25 failures under one name write 20 rows; the next row reports the rest as dropped", async () => {
    let t = 1_800_000_000_000;
    diagDeps.now = () => t;
    for (let i = 0; i < 25; i++) {
      const r = await call("/api/noted/2026-W40");
      expect(r.status).toBe(502);                                   // dropped or not, the response is the same
      expect((await r.json() as any).diag_id).toBeTruthy();
    }
    expect(await rows()).toHaveLength(20);
    t += 61_000;
    await call("/api/noted/2026-W40");
    const all = await rows();
    expect(all).toHaveLength(21);
    expect(JSON.parse(all[20].context).dropped).toBe(5);
    await call("/api/noted/2026-W40");
    expect(JSON.parse((await rows())[21].context).dropped).toBeUndefined();
  });

  it("ok, slow and started share a quota of 5, and it does not eat the failure quota", async () => {
    diagDeps.now = () => 1_800_000_000_000;
    for (const [i, outcome] of (["ok", "slow", "started", "ok", "ok", "ok", "slow"] as const).entries()) {
      recordEvent({ DB } as Env, { id: `S${i}`, kind: "op", name: "pdf.render", outcome });
    }
    await vi.waitFor(async () => expect(await rows()).toHaveLength(5));
    recordEvent({ DB } as Env, { id: "F", kind: "op", name: "pdf.render", outcome: "fail" });
    await vi.waitFor(async () => expect(await rows()).toHaveLength(6));
  });

  it("all later rows of an admitted id land, past the quota", async () => {
    diagDeps.now = () => 1_800_000_000_000;
    const e = { DB } as Env;
    for (let i = 0; i < 5; i++) recordEvent(e, { id: `K${i}`, kind: "op", name: "pdf.render", outcome: "started" });
    for (let i = 0; i < 5; i++) recordEvent(e, { id: `K${i}`, kind: "op", name: "pdf.render", outcome: "ok" });
    await vi.waitFor(async () => expect(await rows()).toHaveLength(10));
  });

  it("the 6th started is refused, but the fail of that id is written and reports the dropped row", async () => {
    diagDeps.now = () => 1_800_000_000_000;
    const e = { DB } as Env;
    for (let i = 0; i < 5; i++) recordEvent(e, { id: `K${i}`, kind: "op", name: "pdf.render", outcome: "started" });
    recordEvent(e, { id: "SIXTH", kind: "op", name: "pdf.render", outcome: "started" });
    recordEvent(e, { id: "SIXTH", kind: "op", name: "pdf.render", outcome: "fail" });
    await vi.waitFor(async () => expect(await rows()).toHaveLength(6));
    const sixth = (await rows()).filter((r) => r.id === "SIXTH");
    expect(sixth).toMatchObject([{ outcome: "fail" }]);
    expect(JSON.parse(sixth[0].context).dropped).toBe(1);
  });

  it("a non-fail row of a refused id stays refused while its quota is spent", async () => {
    diagDeps.now = () => 1_800_000_000_000;
    const e = { DB } as Env;
    for (let i = 0; i < 5; i++) recordEvent(e, { id: `K${i}`, kind: "op", name: "pdf.render", outcome: "started" });
    recordEvent(e, { id: "SIXTH", kind: "op", name: "pdf.render", outcome: "started" });
    recordEvent(e, { id: "SIXTH", kind: "op", name: "pdf.render", outcome: "ok" });
    await vi.waitFor(async () => expect(await rows()).toHaveLength(5));
    expect((await rows()).filter((r) => r.id === "SIXTH")).toEqual([]);
  });

  it("a fail past the fail quota is refused", async () => {
    diagDeps.now = () => 1_800_000_000_000;
    const e = { DB } as Env;
    for (let i = 0; i < 21; i++) recordEvent(e, { id: `F${i}`, kind: "op", name: "pdf.render", outcome: "fail" });
    await vi.waitFor(async () => expect(await rows()).toHaveLength(20));
    expect((await rows()).map((r) => r.id)).not.toContain("F20");
  });
});

describe("recording must never affect the response", () => {
  it("no ExecutionContext: c.executionCtx would throw, the response is unchanged", async () => {
    const r = await testApp().request("/api/noted/2026-W40", {}, { DB } as Env);
    expect(r.status).toBe(502);
    expect((await r.json() as any).error).toBe("pdf failed");
    await vi.waitFor(async () => expect(await rows()).toHaveLength(1));
    const c = { get executionCtx(): ExecutionContext { throw new Error("no ctx"); } };
    expect(() => deferOf(c as any)(Promise.resolve())).not.toThrow();
  });

  it("deferOf swallows a rejection when there is no ExecutionContext", async () => {
    const c = { get executionCtx(): ExecutionContext { throw new Error("no ctx"); } };
    const seen: unknown[] = [];
    const onUnhandled = (e: unknown) => seen.push(e);
    (globalThis as any).addEventListener?.("unhandledrejection", onUnhandled);
    deferOf(c as any)(Promise.reject(new Error("x")));
    await new Promise((res) => setTimeout(res, 5));
    (globalThis as any).removeEventListener?.("unhandledrejection", onUnhandled);
    expect(seen).toEqual([]);
  });

  const failingDbs: [string, () => unknown][] = [
    ["prepare throws", () => ({ prepare() { throw new Error("D1 down"); } })],
    ["run rejects", () => ({ prepare: () => ({ bind: () => ({ run: async () => { throw new Error("no such table: diag_events"); } }) }) })],
    ["no DB at all", () => undefined],
  ];
  for (const [label, db] of failingDbs) {
    it(`D1 failure (${label}): the response is unchanged`, async () => {
      const errs = vi.spyOn(console, "error").mockImplementation(() => {});
      const r = await call("/api/noted/2026-W40", {}, { DB: db() as D1Database });
      expect(r.status).toBe(502);
      expect((await r.json() as any).error).toBe("pdf failed");
      expect(r.headers.get("X-Diag-Id")).toMatch(/^.{5}$/);
      const ok = await call("/api/ok", {}, { DB: db() as D1Database });
      expect(ok.status).toBe(200);
      errs.mockRestore();
    });
  }

  it("the table being absent does not change the response", async () => {
    const errs = vi.spyOn(console, "error").mockImplementation(() => {});
    await DB.prepare("ALTER TABLE diag_events RENAME TO diag_events_away").run();
    try {
      const r = await call("/api/noted/2026-W40");
      expect(r.status).toBe(502);
      expect((await r.json() as any).error).toBe("pdf failed");
      expect(errs.mock.calls.some((a) => String(a[0]).includes("[diag]"))).toBe(true);
    } finally {
      await DB.prepare("ALTER TABLE diag_events_away RENAME TO diag_events").run();
      errs.mockRestore();
    }
  });

  it("recordEvent itself never throws, whatever it is given", () => {
    const errs = vi.spyOn(console, "error").mockImplementation(() => {});
    const loop: any = {}; loop.self = loop;
    expect(() => recordEvent({} as Env, { id: "X", kind: "op", name: "n", outcome: "fail", context: loop })).not.toThrow();
    expect(() => recordEvent({ DB } as Env, { id: "Y", kind: "op", name: "n", outcome: "fail" }, () => { throw new Error("defer"); })).not.toThrow();
    errs.mockRestore();
  });
});

describe("recordEvent cleaning", () => {
  it("leaves functions, symbols and undefined out of the context", async () => {
    const { ctx, flush } = fakeCtx();
    recordEvent({ DB } as Env, { id: "ABCDE", kind: "op", name: "n", outcome: "fail", context: {
      keep: 1, flag: false, none: null, big: 5n, fn() {}, sym: Symbol("s"), undef: undefined, list: [1, undefined, () => {}, Symbol("t"), "x"],
    } }, (p) => ctx.waitUntil(p));
    await flush();
    expect(JSON.parse((await rows())[0].context)).toEqual({ keep: 1, flag: false, none: null, big: "5", list: [1, "x"] });
  });
  it("scrubs error, stack and context, truncates, keeps steps", async () => {
    const { ctx, flush } = fakeCtx();
    recordEvent({ DB } as Env, {
      id: "ABCDE", kind: "op", name: "pdf.render", outcome: "fail", ms: 12.6, steps: { launch: 1200 },
      error: "at /Users/alice/a?k=v " + "e".repeat(3000), stack: "Bearer tok123 " + "s".repeat(5000),
      context: { week: "2026-W40", url_path: "https://x.test/p?secret=1", nested: { home: "/home/alice/x" } },
    }, (p) => ctx.waitUntil(p));
    await flush();
    const [r] = await rows();
    expect(r.error.length).toBe(2000);
    expect(r.stack.length).toBe(4000);
    expect(r.ms).toBe(13);
    expect(JSON.parse(r.steps)).toEqual({ launch: 1200 });
    expect(JSON.stringify(r)).not.toMatch(/alice|tok123|secret=1|k=v/);
    expect(JSON.parse(r.context)).toMatchObject({ week: "2026-W40", url_path: "https://x.test/p" });
    expect(new Date(r.at).toISOString()).toBe(r.at);
  });
});

describe("pruneDiag", () => {
  it("deletes only rows older than 30 days", async () => {
    const now = Date.parse("2026-11-02T00:00:00Z");
    const put = (id: string, at: string) => DB.prepare("INSERT INTO diag_events (id, at, kind, name, outcome) VALUES (?1, ?2, 'op', 'n', 'ok')").bind(id, at).run();
    await put("OLD", "2026-10-02T23:59:59.000Z");
    await put("EDGE", "2026-10-03T00:00:00.000Z");
    await put("NEW", "2026-11-01T00:00:00.000Z");
    await pruneDiag(DB, now);
    expect((await rows()).map((r) => r.id)).toEqual(["EDGE", "NEW"]);
  });

  async function runCron(iso: string) {
    await DB.prepare("INSERT INTO diag_events (id, at, kind, name, outcome) VALUES ('OLD', '2020-01-01T00:00:00.000Z', 'op', 'n', 'ok')").run();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(iso));
    const { ctx, flush } = fakeCtx();
    await scheduled({ cron: "*/5 * * * *" } as ScheduledController, { DB } as Env, ctx);
    await flush();
    vi.useRealTimers();
    return (await rows()).map((r) => r.id);
  }
  it("the cron prunes in its cleanup round", async () => {
    expect(await runCron("2026-11-02T03:02:00Z")).toEqual([]);
  });
  it("and not in the other rounds", async () => {
    expect(await runCron("2026-11-02T03:12:00Z")).toEqual(["OLD"]);
  });
});

describe("an uncaught parse error", () => {
  it("is recorded by class and length: its message quotes the input", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await call("/api/throws-parse")).status).toBe(500);
    const [r] = await rows();
    expect(r.error).toMatch(/SyntaxError \(\d+ chars\)/);
    expect(`${r.error}${r.stack}`).not.toContain("SECRET-BODY");
    vi.restoreAllMocks();
  });
});

describe("GET /api/diag/events", () => {
  const iso = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
  const put = (o: { id: string; hoursAgo: number; kind?: string; name?: string; outcome?: string; ms?: number; version?: string; steps?: string }) =>
    DB.prepare("INSERT INTO diag_events (id, at, kind, name, outcome, ms, version, steps) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)")
      .bind(o.id, iso(o.hoursAgo), o.kind ?? "op", o.name ?? "pdf.render", o.outcome ?? "ok", o.ms ?? null, o.version ?? "v1", o.steps ?? null).run();
  const ids = async (q: string) => {
    const r = await api(`/api/diag/events${q}`);
    expect(r.status).toBe(200);
    return ((await r.json()) as any).events.map((e: any) => e.id);
  };

  it("needs auth", async () => {
    expect((await rawFetch("/api/diag/events")).status).toBe(401);
  });

  it("defaults to the last 24 hours, newest first", async () => {
    await put({ id: "OLDER", hoursAgo: 30 });
    await put({ id: "A", hoursAgo: 2 });
    await put({ id: "B", hoursAgo: 1 });
    expect(await ids("")).toEqual(["B", "A"]);
  });

  it("filters by kind, name, outcome, since, until", async () => {
    await put({ id: "A", hoursAgo: 40, kind: "client", name: "x", outcome: "fail" });
    await put({ id: "B", hoursAgo: 5, kind: "op", name: "pdf.render", outcome: "ok" });
    await put({ id: "C", hoursAgo: 1, kind: "request", name: "GET /a", outcome: "fail" });
    expect(await ids("?since=7d&kind=client")).toEqual(["A"]);
    expect(await ids("?name=pdf.render")).toEqual(["B"]);
    expect(await ids("?outcome=fail")).toEqual(["C"]);
    expect(await ids("?since=2h")).toEqual(["C"]);
    expect(await ids(`?since=7d&until=${encodeURIComponent(iso(3))}`)).toEqual(["B", "A"]);
  });

  it("an id is found beyond the default window, in any case, with all its rows", async () => {
    await put({ id: "E7K2A", hoursAgo: 240, name: "pdf.render", outcome: "fail" });
    await put({ id: "E7K2A", hoursAgo: 239.9, kind: "request", name: "GET /a", outcome: "fail" });
    await put({ id: "OTHER", hoursAgo: 240 });
    expect(await ids("?id=e7k2a")).toEqual(["E7K2A", "E7K2A"]);
  });

  it("limit defaults to 50 and is capped at 200", async () => {
    await DB.batch(Array.from({ length: 205 }, (_, i) => DB.prepare("INSERT INTO diag_events (id, at, kind, name, outcome) VALUES (?1, ?2, 'op', 'n', 'ok')").bind(`I${i}`, iso(1))));
    expect(await ids("")).toHaveLength(50);
    expect(await ids("?limit=3")).toHaveLength(3);
    expect(await ids("?limit=9999")).toHaveLength(200);
  });

  it("returns steps and context as objects", async () => {
    await put({ id: "A", hoursAgo: 1, steps: '{"launch":1200}' });
    const [e] = ((await (await api("/api/diag/events")).json()) as any).events;
    expect(e.steps).toEqual({ launch: 1200 });
    expect(e.context).toBeNull();
  });

  it("a bad since is a 400", async () => {
    expect((await api("/api/diag/events?since=soon")).status).toBe(400);
    expect((await api("/api/diag/events?since=99999999999d")).status).toBe(400);
    expect((await api("/api/diag/events?until=99999999999d")).status).toBe(400);
    expect((await api("/api/diag/summary?since=99999999999d")).status).toBe(400);
  });
});

describe("GET /api/diag/summary", () => {
  const iso = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
  const put = (name: string, version: string, outcome: string, ms: number | null, hoursAgo = 1, kind = "op") =>
    DB.prepare("INSERT INTO diag_events (id, at, kind, name, outcome, ms, version) VALUES ('X', ?1, ?2, ?3, ?4, ?5, ?6)").bind(iso(hoursAgo), kind, name, outcome, ms, version).run();

  it("groups by name and version: count, failures, p50, max", async () => {
    await put("pdf.render", "v1", "ok", 100, 5);
    await put("pdf.render", "v1", "ok", 300, 5);
    await put("pdf.render", "v1", "ok", 200, 5);
    await put("pdf.render", "v2", "fail", 900, 2);
    await put("pdf.render", "v2", "ok", 400, 2);
    await put("pdf.render", "v2", "started", null, 2);       // a started row is not a run
    await put("harvest", "wl-1", "fail", 50, 1, "collector"); // a collector's version is not a deployment
    await put("ancient", "v0", "ok", 1, 100);
    const body = await (await api("/api/diag/summary")).json() as any;
    const of = (n: string, v: string) => body.groups.find((g: any) => g.name === n && g.version === v);
    expect(of("pdf.render", "v1")).toEqual({ name: "pdf.render", kind: "op", version: "v1", count: 3, fails: 0, p50_ms: 200, p50_ok: 200, max_ms: 300 });
    expect(of("pdf.render", "v2")).toEqual({ name: "pdf.render", kind: "op", version: "v2", count: 2, fails: 1, p50_ms: 400, p50_ok: 400, max_ms: 900 });
    expect(of("harvest", "wl-1")).toMatchObject({ kind: "collector", count: 1, fails: 1 });
    expect(of("ancient", "v0")).toBeUndefined();
    const wide = await (await api("/api/diag/summary?since=7d")).json() as any;
    expect(wide.groups.find((g: any) => g.name === "ancient")).toBeTruthy();
  });

  it("p50_ok leaves out what is not ok: fast failures do not pull it down, and no ok row gives null", async () => {
    const ins = (name: string, outcome: string, ms: number) =>
      DB.prepare("INSERT INTO diag_events (id, at, kind, name, outcome, ms, version) VALUES ('X', ?1, 'op', ?2, ?3, ?4, 'v1')")
        .bind(new Date().toISOString(), name, outcome, ms).run();
    for (const ms of [50, 60, 70, 80]) await ins("mixed", "fail", ms);
    for (const ms of [5000, 7000]) await ins("mixed", "ok", ms);
    await ins("mixed", "started", 1);
    await ins("broken", "fail", 90);
    await ins("slowreq", "slow", 6000);
    const body = await (await api("/api/diag/summary")).json() as any;
    const of = (n: string) => body.groups.find((g: any) => g.name === n);
    expect(of("mixed")).toMatchObject({ p50_ms: 70, p50_ok: 5000 });
    expect(of("broken")).toMatchObject({ p50_ms: 90, p50_ok: null });
    expect(of("slowreq")).toMatchObject({ p50_ms: 6000, p50_ok: null });
  });

  it("an operation with no durations has a null p50", async () => {
    await put("x", "v1", "fail", null);
    const body = await (await api("/api/diag/summary")).json() as any;
    expect(body.groups[0]).toEqual({ name: "x", kind: "op", version: "v1", count: 1, fails: 1, p50_ms: null, p50_ok: null, max_ms: null });
  });

  it("empty: no groups", async () => {
    expect(await (await api("/api/diag/summary")).json()).toMatchObject({ groups: [] });
  });

  it("current_version is what serves this request, not the newest row", async () => {
    await put("pdf.render", "old-bad-version", "fail", 10);
    const body = await (await diag.request("/summary", {}, { DB, CF_VERSION_METADATA: { id: "ver-now" } } as Env)).json() as any;
    expect(body.current_version).toBe("ver-now");
    expect(body).not.toHaveProperty("latest_version");
  });

  it("current_version is unknown without the binding", async () => {
    const body = await (await diag.request("/summary", {}, { DB } as Env)).json() as any;
    expect(body.current_version).toBe("unknown");
  });
});

describe("through the real app", () => {
  it("/api/health stays outside: no diag work, no auth", async () => {
    const r = await rawFetch("/api/health");
    expect(await r.json()).toEqual({ ok: true });
    expect(r.headers.get("X-Diag-Id")).toBeNull();
  });

  it("an uncaught route failure is a 500 with diag_id and a row under the route template", async () => {
    await DB.prepare("ALTER TABLE tasks RENAME TO tasks_away").run();
    try {
      const r = await api("/api/tasks?secret=abc");
      expect(r.status).toBe(500);
      const body = await r.json() as any;
      expect(body.diag_id).toBe(r.headers.get("X-Diag-Id"));
      await vi.waitFor(async () => expect(await rows()).toHaveLength(1));
      const [row] = await rows();
      expect(row).toMatchObject({ id: body.diag_id, kind: "request", outcome: "fail", status: 500, name: "GET /api/tasks" });
      expect(row.error).toContain("tasks");
      expect(JSON.stringify(row)).not.toContain("secret");
    } finally {
      await DB.prepare("ALTER TABLE tasks_away RENAME TO tasks").run();
    }
  });

  it("404s through the real app are unchanged and unrecorded", async () => {
    const r = await api("/api/no-such-thing");
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ error: "not found" });
    await new Promise((res) => setTimeout(res, 5));
    expect(await rows()).toEqual([]);
  });

  it("the deployed config binds the version metadata", () => {
    expect(cfg).toMatch(/"version_metadata":\s*\{\s*"binding":\s*"CF_VERSION_METADATA"\s*\}/);
  });
});

describe("POST /api/diag/collector", () => {
  const post = (body: unknown) => api("/api/diag/collector", { method: "POST", body: JSON.stringify(body) });

  it("records kind=collector named after the job and answers its id", async () => {
    const r = await post({
      machine: "mac", job: "harvest", phase: "ingest", error: "rejected=1 at /Users/alice/x", ms: 1234.4,
      counts: { rejected: 1, parked: 2 }, version: "wl-v0.3.0",
    });
    expect(r.status).toBe(200);
    const { id } = await r.json() as { id: string };
    expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}$/);
    const [row] = await rows();
    expect(row).toMatchObject({ id, kind: "collector", name: "harvest", outcome: "fail", ms: 1234, version: "wl-v0.3.0" });
    expect(row.error).not.toContain("alice");
    expect(JSON.parse(row.context)).toEqual({ machine: "mac", phase: "ingest", counts: { rejected: 1, parked: 2 } });
  });

  it("the version is the wl build, never the serving Worker's", async () => {
    const e = { ...(env as any), DB, CF_VERSION_METADATA: { id: "worker-1" } } as Env;
    await diag.fetch(new Request("http://t.test/collector", { method: "POST", body: JSON.stringify({ machine: "m", job: "review" }) }), e);
    expect((await rows())[0].version).toBe("unknown");
  });

  it.each(["harvest", "review", "plan-judge", "deliverables"])("accepts the job %s", async (job) => {
    expect((await post({ machine: "m", job })).status).toBe(200);
  });

  it("only machine and job are required", async () => {
    expect((await post({ machine: "m", job: "plan-judge" })).status).toBe(200);
    expect((await rows())[0]).toMatchObject({ name: "plan-judge", error: null, ms: null });
  });

  it.each([
    ["no machine", { job: "harvest" }],
    ["no job", { machine: "m" }],
    ["empty job", { machine: "m", job: "" }],
    ["a job wl does not run", { machine: "m", job: "pdf.render" }],
    ["a count that is no number", { machine: "m", job: "harvest", counts: { a: "1" } }],
    ["ms that is no number", { machine: "m", job: "harvest", ms: "fast" }],
  ])("%s is 400 and writes nothing", async (_, body) => {
    expect((await post(body)).status).toBe(400);
    expect(await rows()).toEqual([]);
  });

  it("not JSON is 400, and an oversized body is 413", async () => {
    expect((await api("/api/diag/collector", { method: "POST", body: "not json" })).status).toBe(400);
    expect((await post({ machine: "m", job: "harvest", error: "x".repeat(70_000) })).status).toBe(413);
  });

  it("is authenticated like the rest of the API", async () => {
    const r = await rawFetch("/api/diag/collector", { method: "POST", body: JSON.stringify({ machine: "m", job: "j" }) });
    expect(r.status).toBe(401);
  });
});

describe("POST /api/diag/client", () => {
  const post = (body: unknown) => api("/api/diag/client", { method: "POST", body: JSON.stringify(body) });
  beforeEach(async () => { resetDiagLimits(); await DB.prepare("DELETE FROM diag_events").run(); });

  it("records kind=client with a fresh id, and answers 204", async () => {
    const r = await post({ message: "boundary: boom", stack: "at f", route: "#/v2/now", build: "abc" });
    expect(r.status).toBe(204);
    const [row] = await rows();
    expect(row).toMatchObject({ kind: "client", name: "client", outcome: "fail", error: "boundary: boom", stack: "at f", version: "abc" });
    expect(row.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}$/);
    expect(JSON.parse(row.context)).toEqual({ route: "#/v2/now" });
  });

  it("the version is the page's build, not the serving Worker's; unknown without one", async () => {
    const e = { ...(env as any), DB, CF_VERSION_METADATA: { id: "worker-1" } } as Env;
    const send = (body: unknown) => diag.fetch(new Request("http://t.test/client", { method: "POST", body: JSON.stringify(body) }), e);
    await send({ message: "a", build: "1a2b3c4d" });
    await send({ message: "b" });
    await send({ message: "c", build: "" });
    expect((await rows()).map((r) => r.version)).toEqual(["1a2b3c4d", "unknown", "unknown"]);
  });

  it("each report gets its own id", async () => {
    await post({ message: "a" }); await post({ message: "b" });
    const [a, b] = await rows();
    expect(a.id).not.toBe(b.id);
  });

  it("scrubs what the browser sent", async () => {
    await post({ message: "at /Users/alice/x?token=abc Bearer sekret", stack: "eyJabc.def.ghi", route: "#/v2/now" });
    const [row] = await rows();
    expect(row.error).not.toMatch(/alice|sekret|token=abc/);
    expect(row.stack).not.toContain("eyJabc");
  });

  it("truncates an oversize report: one row stays within 8 KB", async () => {
    const r = await post({ message: "m".repeat(20_000), stack: "s".repeat(20_000), route: "r".repeat(9000), build: "b".repeat(9000) });
    expect(r.status).toBe(204);
    const [row] = await rows();
    expect(row.error.length + row.stack.length + row.context.length).toBeLessThanOrEqual(8 * 1024);
  });

  it("refuses a body far beyond any report without recording it", async () => {
    expect((await post({ message: "m".repeat(70_000) })).status).toBe(413);
    expect(await rows()).toHaveLength(0);
  });

  it("400 when the message is missing or a field has the wrong type, or the body is not JSON", async () => {
    expect((await post({ stack: "s" })).status).toBe(400);
    expect((await post({ message: "" })).status).toBe(400);
    expect((await post({ message: "m", route: 1 })).status).toBe(400);
    expect((await api("/api/diag/client", { method: "POST", body: "not json" })).status).toBe(400);
    expect(await rows()).toHaveLength(0);
  });

  it("401 without credentials", async () => {
    const r = await rawFetch("/api/diag/client", { method: "POST", body: JSON.stringify({ message: "m" }) });
    expect(r.status).toBe(401);
    expect(await rows()).toHaveLength(0);
  });

  it("a failing store does not change the answer", async () => {
    const e = { ...(env as any), DB: { prepare() { throw new Error("no table"); } } } as Env;
    const r = await diag.fetch(new Request("http://t.test/client", { method: "POST", body: JSON.stringify({ message: "m" }) }), e);
    expect(r.status).toBe(204);
  });
});
