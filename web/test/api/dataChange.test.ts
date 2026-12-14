// motion r2b 设计 §4.2: which network answers count as "the data changed". A real QueryClient, query functions the
// test controls (each answer is a fresh copy, so structural sharing keeps the reference when it is equal), and
// performance.now() under the test's hand.
import { MutationObserver, QueryClient, QueryObserver, type Query } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  answerJustSkipped, dataJustChanged, markLanguageRefetch, ownRefetch, watchDataChanges, writeBegan, writeEnded, writeWindowOpen,
} from "../../src/api/dataChange";
import { api } from "../../src/api/client";
import { notPrefs } from "../../src/api/useApiLang";
import { PREFS_KEY } from "../../src/prefs/usePrefs";
import { LIMIT } from "../../src/motion/tokens";
import type { Prefs } from "../../src/prefs/types";

let T = 10_000;
const tick = (ms: number) => { T += ms; };
const later = () => tick(LIMIT.landed + 100);          // well past every window
const all = () => true;

let qc: QueryClient;
const src: Record<string, unknown> = {};
const fail: Record<string, boolean> = {};
/** a key whose next answers wait for release() */
const held: Record<string, { wait: Promise<void>; release: () => void } | undefined> = {};
function hold(key: string) {
  let release!: () => void;
  const wait = new Promise<void>((r) => { release = r; });
  held[key] = { wait, release: () => { held[key] = undefined; release(); } };
  return held[key]!;
}
const fn = (key: string) => async () => {
  const h = held[key];
  if (h) await h.wait;
  if (fail[key]) throw new Error(`${key} failed`);
  return structuredClone(src[key]);
};
const query = (key: string) => qc.getQueryCache().find({ queryKey: [key] }) as Query;
const idle = (key: string) => vi.waitFor(() => { if (!query(key) || query(key).state.fetchStatus !== "idle") throw new Error("still fetching"); });
const subs: (() => void)[] = [];
/** An observer on `key`, subscribed (it mounts: fetches unless disabled), its first answer in. */
async function observe(key: string, value: unknown, o: { enabled?: boolean; meta?: Record<string, unknown> } = {}) {
  if (!(key in src)) src[key] = value;
  const obs = new QueryObserver(qc, { queryKey: [key], queryFn: fn(key), ...o });
  subs.push(obs.subscribe(() => {}));
  if (o.enabled !== false) await idle(key);
  return obs;
}
const poll = (obs: { refetch: () => Promise<unknown> }) => obs.refetch();

beforeEach(() => {
  T = 10_000;
  vi.spyOn(performance, "now").mockImplementation(() => T);
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const k of Object.keys(src)) delete src[k];
  for (const k of Object.keys(fail)) delete fail[k];
  for (const k of Object.keys(held)) delete held[k];
});
afterEach(() => { for (const u of subs.splice(0)) u(); qc.clear(); vi.unstubAllGlobals(); });

describe("dataChange: a network answer with new data (设计 §4.2)", () => {
  it("a query's first answer is not a change", async () => {
    watchDataChanges(qc);
    await observe("a", { v: 1 });
    expect(dataJustChanged()).toBe(false);
    src.b = { v: 1 };
    await qc.prefetchQuery({ queryKey: ["b"], queryFn: fn("b") });   // a first answer with no observer mount (no mark)
    expect(dataJustChanged()).toBe(false);
  });
  it("a refetch with equal data is not a change (structural sharing keeps the reference)", async () => {
    watchDataChanges(qc);
    const obs = await observe("a", { v: 1 });
    later();
    await poll(obs);
    expect(dataJustChanged()).toBe(false);
  });
  it("a refetch with new data is a change for LIMIT.landed, then not", async () => {
    watchDataChanges(qc);
    const obs = await observe("a", { v: 1 });
    later();
    src.a = { v: 2 };
    await poll(obs);
    expect(dataJustChanged()).toBe(true);
    tick(LIMIT.landed - 1);
    expect(dataJustChanged()).toBe(true);
    tick(1);
    expect(dataJustChanged()).toBe(false);
  });
  it("the language refetch's answers are not a change; the next poll with new data is", async () => {
    watchDataChanges(qc);
    const obs = await observe("a", { v: "中" });
    later();
    src.a = { v: "日" };
    markLanguageRefetch(qc, all);
    await qc.invalidateQueries();
    expect(dataJustChanged()).toBe(false);
    later();
    src.a = { v: "日2" };
    await poll(obs);
    expect(dataJustChanged()).toBe(true);
  });
});

describe("S1: only the queries the language refetch really refetches get its mark", () => {
  it("a failed language refetch keeps its mark: the next answer (in the new language) is not a change", async () => {
    watchDataChanges(qc);
    const obs = await observe("a", { v: "中" });
    later();
    markLanguageRefetch(qc, all);
    fail.a = true;
    await qc.invalidateQueries();
    expect(query("a").state.status).toBe("error");
    fail.a = false;
    later();
    src.a = { v: "日" };
    await poll(obs);
    expect(dataJustChanged()).toBe(false);          // the mark was still there
    later();
    src.a = { v: "日2" };
    await poll(obs);
    expect(dataJustChanged()).toBe(true);           // and it was used up by that answer
  });
  it("an inactive / disabled query gets no language mark", async () => {
    watchDataChanges(qc);
    await observe("gone", { v: 1 });
    subs.pop()!();                                   // no observer left: inactive
    src.off = { v: 1 };
    await observe("off", { v: 1 }, { enabled: false });
    await query("off").fetch();                      // its first answer
    later();
    markLanguageRefetch(qc, all);
    for (const k of ["gone", "off"]) {
      later();
      src[k] = { v: 2 };
      await query(k).fetch();                        // a later fetch of its own (no observer mount): new data
      expect(dataJustChanged(), k).toBe(true);
    }
  });
  it("the predicate is honoured: with notPrefs, prefs gets no mark and its next new answer is a change (O1 review LOW-1)", async () => {
    watchDataChanges(qc);
    const prefs = await observe(PREFS_KEY[0], { lang: "zh" });
    await observe("a", { v: "中" });
    later();
    src.a = { v: "日" };
    markLanguageRefetch(qc, notPrefs);
    await qc.invalidateQueries({ predicate: notPrefs });
    expect(dataJustChanged()).toBe(false);          // a's language answer: marked
    later();
    src[PREFS_KEY[0]] = { lang: "ja" };
    await poll(prefs);
    expect(dataJustChanged()).toBe(true);           // prefs was left out: no mark to swallow its answer
  });
});

describe("S2: a manual write (setQueryData) is never a network answer", () => {
  it("a manual setQueryData (optimistic or write-through) is not a change", async () => {
    watchDataChanges(qc);
    await observe("a", { v: 1 });
    later();
    qc.setQueryData(["a"], { v: 9 });
    expect(dataJustChanged()).toBe(false);
  });
  it("a manual write during the language refetch does not use up its mark", async () => {
    watchDataChanges(qc);
    await observe("a", { v: "中" });
    later();
    const h = hold("a");
    src.a = { v: "日" };
    markLanguageRefetch(qc, all);
    const p = qc.invalidateQueries();
    qc.setQueryData(["a"], { v: "written" });       // a plan write's write-through lands first
    h.release();
    await p;
    expect(dataJustChanged()).toBe(false);          // the language answer still had its mark
  });
  it("a prefs setQueryData is not a change", async () => {
    watchDataChanges(qc);
    await observe("prefs", { lang: "zh" });
    later();
    qc.setQueryData(["prefs"], { lang: "ja" });
    expect(dataJustChanged()).toBe(false);
  });
});

describe("S3: an observer's mount fetch is marked, whatever the observer count", () => {
  it("a second observer whose mount fetches: that answer is not a change", async () => {
    watchDataChanges(qc);
    await observe("a", { v: 1 });
    later();
    src.a = { v: 2 };
    await observe("a", { v: 2 });                    // a page come back to, the other page still on the same key
    expect(query("a").getObserversCount()).toBe(2);
    expect(dataJustChanged()).toBe(false);
  });
  it("an observer added while a poll is in flight: that poll's new data is a change", async () => {
    watchDataChanges(qc);
    const obs = await observe("a", { v: 1 });
    later();
    const h = hold("a");
    src.a = { v: 2 };
    const p = poll(obs);
    const second = new QueryObserver(qc, { queryKey: ["a"], queryFn: fn("a") });
    subs.push(second.subscribe(() => {}));
    await Promise.resolve();
    h.release();
    await p; await idle("a");
    expect(dataJustChanged()).toBe(true);
  });
  it("an observer added with no fetch (enabled: false) leaves no mark", async () => {
    watchDataChanges(qc);
    await observe("a", { v: 1 });
    subs.pop()!();                                   // no observer left
    later();
    await observe("a", { v: 1 }, { enabled: false }); // the first observer again, but it does not fetch
    await Promise.resolve();
    later();
    src.a = { v: 2 };
    await query("a").fetch();
    expect(dataJustChanged()).toBe(true);
  });
});

describe("cancel never uses up a mark", () => {
  it("a language refetch cancelled by a second switch keeps its mark for the second answer", async () => {
    watchDataChanges(qc);
    const obs = await observe("a", { v: "中" });
    later();
    hold("a");
    src.a = { v: "日" };
    markLanguageRefetch(qc, all);
    void qc.invalidateQueries().catch(() => {});
    // the second switch (useApiLang): cancel, mark again, refetch
    await qc.cancelQueries();
    src.a = { v: "EN" };
    markLanguageRefetch(qc, all);
    held.a = undefined;
    await qc.invalidateQueries();
    expect(query("a").state.data).toEqual({ v: "EN" });
    expect(dataJustChanged()).toBe(false);
    later();
    src.a = { v: "EN-b" };
    await poll(obs);
    expect(dataJustChanged()).toBe(true);
  });
});

describe("the user's own writes never glow (设计 §4.2「自己的写入不亮」)", () => {
  it("a mutation's onSettled invalidation answers are not a change (task-totals recomputed by the server)", async () => {
    watchDataChanges(qc);
    await observe("task-totals", { h: 1 });
    later();
    src["task-totals"] = { h: 2 };                   // linking a session moves the server's totals
    const m = new MutationObserver(qc, {
      mutationFn: async () => "ok",
      onSettled: () => qc.invalidateQueries({ queryKey: ["task-totals"] }),
    });
    await m.mutate();
    await idle("task-totals");
    expect(query("task-totals").state.data).toEqual({ h: 2 });
    expect(dataJustChanged()).toBe(false);
    m.reset();
  });
  it("a non-GET request outside useMutation (a report cell write): the refetch right after is not a change", async () => {
    watchDataChanges(qc);
    await observe("report", { cell: "a" });
    later();
    writeBegan();
    tick(200);
    writeEnded();
    src.report = { cell: "b" };
    tick(10);
    await qc.invalidateQueries({ queryKey: ["report"] });
    expect(dataJustChanged()).toBe(false);
  });
  it("a poll already in flight when a mutation settles is marked too (accepted: that poll's change is not shown)", async () => {
    watchDataChanges(qc);
    const obs = await observe("timeline", { s: 1 });
    const other = await observe("machines", { m: 1 });
    later();
    const h = hold("timeline"), h2 = hold("machines");
    src.timeline = { s: 2 }; src.machines = { m: 2 };
    const p = poll(obs), p2 = poll(other);           // the 5-minute polls are out
    const m = new MutationObserver(qc, {
      mutationFn: async () => "ok",
      // the invalidate joins the poll in flight (silent cancel): no new "fetch" event
      onSettled: () => { void qc.invalidateQueries({ queryKey: ["timeline"] }); },
    });
    await m.mutate();
    h.release(); h2.release();
    await p; await p2; await idle("timeline"); await idle("machines");
    expect(query("timeline").state.data).toEqual({ s: 2 });
    expect(query("machines").state.data).toEqual({ m: 2 });   // not invalidated: only the scan at the window's opening marks it
    expect(dataJustChanged()).toBe(false);
    m.reset();
  });
  it("a poll that starts after the write window closed, with new data, is a change", async () => {
    watchDataChanges(qc);
    const obs = await observe("a", { v: 1 });
    later();
    writeBegan(); writeEnded();
    tick(LIMIT.landed);
    src.a = { v: 2 };
    await poll(obs);
    expect(dataJustChanged()).toBe(true);
  });
  it("ownRefetch: a delayed invalidate's answer is not a change", async () => {
    watchDataChanges(qc);
    await observe("a", { v: 1 });
    later();
    src.a = { v: 2 };
    await ownRefetch(() => qc.invalidateQueries());   // PolishMark's 5 / 15 / 30 / 60s refetch
    expect(dataJustChanged()).toBe(false);
  });
  it("a query with meta.ownEcho never counts", async () => {
    watchDataChanges(qc);
    const obs = await observe("compose", { p: 1 }, { meta: { ownEcho: true } });
    for (const v of [2, 3]) {
      later();
      src.compose = { p: v };
      await poll(obs);
      expect(dataJustChanged()).toBe(false);
    }
  });
  it("a write mark survives a failed refetch: the next answer is not a change (accepted)", async () => {
    watchDataChanges(qc);
    const obs = await observe("a", { v: 1 });
    later();
    writeBegan(); writeEnded();
    fail.a = true;
    await qc.invalidateQueries();
    expect(query("a").state.status).toBe("error");
    fail.a = false;
    later();
    src.a = { v: 2 };                                // includes the user's own write
    await poll(obs);
    expect(dataJustChanged()).toBe(false);
    later();
    src.a = { v: 3 };
    await poll(obs);
    expect(dataJustChanged()).toBe(true);
  });
  it("ownRefetch around a retry refetch(): its answer is not a change", async () => {
    watchDataChanges(qc);
    const obs = await observe("a", { v: 1 });
    later();
    src.a = { v: 2 };
    await ownRefetch(() => obs.refetch());           // a drawer's 重试 button
    expect(dataJustChanged()).toBe(false);
  });
  it("ownRefetch whose run throws still closes the window: a later poll with new data is a change (O1 review LOW-4)", async () => {
    watchDataChanges(qc);
    const obs = await observe("a", { v: 1 });
    later();
    expect(() => ownRefetch(() => { throw new Error("boom"); })).toThrow("boom");
    tick(LIMIT.landed);
    src.a = { v: 2 };
    await poll(obs);
    expect(dataJustChanged()).toBe(true);
  });
  it("a mutation event while another is pending marks a poll no window opening saw (why the rescan stays: O1 review LOW-5)", async () => {
    const obs = await observe("a", { v: 1 });
    later();
    const h = hold("a");
    src.a = { v: 2 };
    const p = poll(obs);                             // a poll out before anything is watched
    let done!: (v: string) => void;
    const first = new MutationObserver(qc, { mutationFn: () => new Promise<string>((r) => { done = r; }) });
    const pending = first.mutate();
    watchDataChanges(qc);                            // starts with a mutation pending: the window is open, no opening scan
    const second = new MutationObserver(qc, { mutationFn: async () => "ok" });
    await second.mutate();                           // its events come while the first is still pending
    done("ok"); await pending;
    h.release(); await p; await idle("a");
    expect(query("a").state.data).toEqual({ v: 2 });
    expect(dataJustChanged()).toBe(false);
    first.reset(); second.reset();
  });
});

describe("answerJustSkipped, unwatch, no watch", () => {
  it("answerJustSkipped is true for LIMIT.landed after a marked answer, then false", async () => {
    watchDataChanges(qc);
    const obs = await observe("a", { v: 1 });
    later();
    expect(answerJustSkipped()).toBe(false);
    src.a = { v: 2 };
    markLanguageRefetch(qc, all);
    await qc.invalidateQueries();
    expect(answerJustSkipped()).toBe(true);
    tick(LIMIT.landed - 1);
    expect(answerJustSkipped()).toBe(true);
    tick(1);
    expect(answerJustSkipped()).toBe(false);
    src.a = { v: 3 };
    await poll(obs);                                 // an unmarked answer: a change, not a skip
    expect(answerJustSkipped()).toBe(false);
  });
  it("writeWindowOpen: a pending mutation, a non-GET request, an ownRefetch, and LIMIT.landed after each (O2 review LOW-7)", async () => {
    watchDataChanges(qc);
    await observe("a", { v: 1 });
    later();
    expect(writeWindowOpen()).toBe(false);
    let done: (() => void) | null = null;
    const m = new MutationObserver(qc, { mutationFn: () => new Promise<void>((r) => { done = r; }) });
    const p = m.mutate();
    await vi.waitFor(() => { if (!done) throw new Error("not sent"); });
    expect(writeWindowOpen()).toBe(true);
    done!(); await p;
    tick(LIMIT.landed - 1);
    expect(writeWindowOpen()).toBe(true);
    tick(1);
    expect(writeWindowOpen()).toBe(false);
    writeBegan();
    expect(writeWindowOpen()).toBe(true);
    writeEnded(); later();
    ownRefetch(() => expect(writeWindowOpen()).toBe(true));
    later();
    expect(writeWindowOpen()).toBe(false);
    m.reset();
  });
  it("writeWindowOpen: a bare manual write (setQueryData, prefs' write-through) counts for LIMIT.landed (O2 review LOW-7)", async () => {
    watchDataChanges(qc);
    await observe("a", { v: 1 });
    later();
    qc.setQueryData(["a"], { v: 2 });
    expect(writeWindowOpen()).toBe(true);
    tick(LIMIT.landed - 1);
    expect(writeWindowOpen()).toBe(true);
    tick(1);
    expect(writeWindowOpen()).toBe(false);
    src.a = { v: 3 };
    await qc.refetchQueries();                       // a network answer opens nothing
    expect(writeWindowOpen()).toBe(false);
  });
  it("after unwatch nothing is recorded", async () => {
    const un = watchDataChanges(qc);
    const obs = await observe("a", { v: 1 });
    later();
    un();
    src.a = { v: 2 };
    await poll(obs);
    expect(dataJustChanged()).toBe(false);
  });
  it("markLanguageRefetch without a watch neither throws nor marks", async () => {
    const obs = await observe("a", { v: "中" });
    expect(() => markLanguageRefetch(qc, all)).not.toThrow();
    watchDataChanges(qc);
    later();
    src.a = { v: "日" };
    await poll(obs);
    expect(dataJustChanged()).toBe(true);            // no mark was left behind
  });
});

describe("api/client opens the write window (设计 §4.2 接线)", () => {
  const answer = (status: number) => vi.fn(async () => new Response(JSON.stringify({ ok: status < 400 }), { status, headers: { "Content-Type": "application/json" } }));
  it("a non-GET request through the client: the refetch right after is not a change", async () => {
    watchDataChanges(qc);
    await observe("prefs-view", { v: 1 });
    later();
    vi.stubGlobal("fetch", answer(200));
    await api.putPrefs({} as Prefs);
    src["prefs-view"] = { v: 2 };
    await qc.invalidateQueries();
    expect(dataJustChanged()).toBe(false);
  });
  it("a failed write still closes the window", async () => {
    watchDataChanges(qc);
    const obs = await observe("a", { v: 1 });
    later();
    vi.stubGlobal("fetch", answer(500));
    await expect(api.putPrefs({} as Prefs)).rejects.toThrow();
    tick(LIMIT.landed);
    src.a = { v: 2 };
    await poll(obs);
    expect(dataJustChanged()).toBe(true);
  });
  it("a GET through the client opens no window", async () => {
    watchDataChanges(qc);
    const obs = await observe("a", { v: 1 });
    later();
    vi.stubGlobal("fetch", answer(200));
    await api.machines();
    src.a = { v: 2 };
    await poll(obs);
    expect(dataJustChanged()).toBe(true);
  });
});
