// motion r2b 设计 §5.2: the run chart tweens only what a poll changed. A real QueryClient watched by api/dataChange
// feeds the chart (its answers are what the test serves), so a remount's or a language switch's answer is a marked
// one, as in the app. The chart canvas gets a recording context: every clearRect starts one picture, and a picture
// painted inside a requestAnimationFrame callback is a tween frame. Pictures are compared by their drawing calls.
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import { useMemo, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ownRefetch, watchDataChanges } from "../../src/api/dataChange";
import { useApiLang } from "../../src/api/useApiLang";
import { DUR, LIMIT, d } from "../../src/motion/tokens";
import { RunChart } from "../../src/pages/now/RunChart";
import { DEFAULT_PREFS } from "../../src/prefs/defaults";
import type { Lang } from "../../src/prefs/types";
import { scenarioInput } from "../../src/predict/scenarios";
import { buildSnapshot, type Snapshot } from "../../src/predict/snapshot";
import { V2Context, type V2Ctx } from "../../src/ui/context";
import { __resetHoverForTests, setHoverTask } from "../../src/ui/hover";
import { applyWorld, resetWorldStore } from "../../src/world/store";
import { rec, type Call } from "../canvas-rec";

const MIN = 60_000;
/** What the timeline query answers: `add` a new session on the T20260929-01 track; `run` minutes more on S7 (running). */
type Data = { add: boolean; run: number; none?: boolean };
let src: Data = { add: false, run: 0 };
/** while set, the timeline's answers wait for it */
let gate: Promise<void> | null = null;
const base = scenarioInput("day");                                    // 2026-10-02 14:20 JST
function snapOf(dt: Data, shift = 0): Snapshot {
  const s = buildSnapshot({ ...base, now: base.now + shift * MIN }, 10);
  const s7 = s.sessions.find((x) => x.id === "S7")!;
  s7.intervals = s7.intervals.map(([a, b], i, all) => (i === all.length - 1 ? [a, b + dt.run * MIN] : [a, b]));
  s7.end += dt.run * MIN;
  if (dt.none) s.sessions = [];                                       // nothing today: no tracks, the chart has no canvas
  if (dt.add) {
    const s8 = s.sessions.find((x) => x.id === "S8")!, a = s8.end + 30 * MIN, b = s8.end + 90 * MIN;
    s.sessions.push({ ...s8, id: "S9", start: a, end: b, intervals: [[a, b]] });
  }
  return s;
}
function Fed({ shift = 0 }: { shift?: number }) {
  const q = useQuery({ queryKey: ["timeline"], queryFn: async () => { if (gate) await gate; return { ...src }; } });
  const snap = useMemo(() => (q.data ? snapOf(q.data, shift) : null), [q.data, shift]);
  return snap ? <RunChart snap={snap} /> : null;
}
function ApiLang({ lang }: { lang: Lang }) { useApiLang(lang); return null; }
let qc: QueryClient;
function Shell({ lang = "zh", apiLang = false, children }: { lang?: Lang; apiLang?: boolean; children: ReactNode }) {
  const ctx: V2Ctx = { prefs: { ...DEFAULT_PREFS, lang }, lang, setPrefs: () => {}, resetPrefs: () => {}, setLang: () => {} };
  return <QueryClientProvider client={qc}><V2Context.Provider value={ctx}>{apiLang ? <ApiLang lang={lang} /> : null}{children}</V2Context.Provider></QueryClientProvider>;
}

/** tweenRuns: rAF callbacks that tween.ts asked for (told apart by the requesting stack) */
/** Every picture the chart canvas got: where its calls start, and whether a rAF callback painted it. */
let calls: Call[] = [], pics: { at: number; raf: boolean }[] = [], inRaf = 0, tweenRuns = 0, width = 300;
const pic = (i: number) => JSON.stringify(calls.slice(pics[i].at, pics[i + 1]?.at ?? calls.length));
const tweenFrames = (from = 0) => pics.slice(from).filter((p) => p.raf).length;
const last = () => pic(pics.length - 1);
/** a picture's drawing calls, without the context state it inherited from the picture before it */
const dots = (p: string) => (JSON.parse(p) as Call[]).filter((c) => !["clearRect", "save", "restore"].includes(c.op));
const step = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function poll(next: Data) { src = next; await act(async () => { await qc.refetchQueries({ queryKey: ["timeline"] }); }); }
/** Shell + the fed chart, its first answer in, and every window a first load opens long over. */
async function mount(o: { world?: "ura" | "omote" } = {}) {
  if (o.world) applyWorld(o.world);
  const r = render(<Shell><Fed /></Shell>);
  await step(LIMIT.landed + 500);
  return r;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"] });
  const raf = window.requestAnimationFrame.bind(window);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { const mine = /pages[\\/]now[\\/]tween\./.test(new Error().stack ?? ""); return raf((t) => { inRaf++; if (mine) tweenRuns++; try { cb(t); } finally { inRaf--; } }); });
  calls = []; pics = []; inRaf = 0; tweenRuns = 0; width = 300; src = { add: false, run: 0 }; gate = null;
  (Element.prototype as unknown as { animate: unknown }).animate = function () { return { finished: new Promise(() => {}), cancel() {}, playState: "running" }; };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ width, height: 100, left: 40, top: 40, right: 40 + width, bottom: 140, x: 40, y: 40, toJSON() {} }) as DOMRect);
  const r = rec();
  calls = r.calls;
  const clear = r.ctx.clearRect.bind(r.ctx);
  r.ctx.clearRect = (...a: Parameters<CanvasRenderingContext2D["clearRect"]>) => { pics.push({ at: calls.length, raf: inRaf > 0 }); clear(...a); };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return this.classList.contains("dia-cv") && this.isConnected ? r.ctx : null;
  } as never);
  // a ResizeObserver reports the box once on observe(), as browsers do
  vi.stubGlobal("ResizeObserver", class {
    constructor(private cb: ResizeObserverCallback) {}
    observe() { this.cb([], this as unknown as ResizeObserver); }
    unobserve() {}
    disconnect() {}
  });
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  watchDataChanges(qc);
});
afterEach(() => {
  qc.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  localStorage.removeItem("wl-degrade");
  act(() => resetWorldStore());
  __resetHoverForTests();
});

/** A tween ran since picture `from`: its frames, the first of them neither the start nor the end picture. */
function expectTween(from: number) {
  const frames = pics.map((p, i) => ({ ...p, i })).filter((p, i) => i >= from && p.raf);
  expect(frames.length).toBeGreaterThan(3);
  const start = pic(from), end = pic(frames.at(-1)!.i);
  expect(start).not.toBe(end);
  const mids = frames.slice(0, -1).map((f) => pic(f.i));
  expect(mids.some((m) => m !== start && m !== end)).toBe(true);
}

describe("RunChart tweens what a poll changed (设计 §5.2)", () => {
  for (const world of ["ura", "omote"] as const) {
    it(`new sessions tween (${world === "ura" ? "里" : "表"})`, async () => {
      await mount({ world });
      const before = last(), n = pics.length;
      await poll({ add: true, run: 0 });
      await step(d(DUR.base) + 100);
      expect(pic(n)).toBe(before);                                       // the tween starts from the old coverage
      expectTween(n);
      const done = pics.length, runs = tweenRuns;
      await step(500);
      expect(pics.length).toBe(done);                                    // and then no frame is left
      expect(tweenRuns).toBe(runs);
    });
  }

  it("first draw does not tween", async () => {
    await mount();
    expect(pics.length).toBeGreaterThan(0);
    expect(tweenFrames()).toBe(0);
  });

  it("a world switch does not tween, even with new coverage in the same draw", async () => {
    await mount();
    const n = pics.length;
    act(() => applyWorld("omote"));
    await step(500);
    expect(pics.length).toBeGreaterThan(n);
    expect(tweenFrames(n)).toBe(0);
    // narrow: both worlds have the minimum dot count (48), so only the world tells the two axes apart
    act(() => resetWorldStore());
    width = 100;
    const view = (s: Snapshot) => <Shell><RunChart snap={s} /></Shell>;
    const r = render(view(snapOf({ add: false, run: 0 })));
    await step(500);
    const m = pics.length;
    act(() => { applyWorld("omote"); r.rerender(view(snapOf({ add: true, run: 0 }))); });
    await step(500);
    expect(pics.length).toBeGreaterThan(m);
    expect(tweenFrames(m)).toBe(0);
  });

  it("a language switch does not tween (its refetch brings new coverage: a marked answer)", async () => {
    applyWorld("ura");
    const r = render(<Shell apiLang><Fed /></Shell>);
    await step(LIMIT.landed + 500);
    const before = last(), n = pics.length;
    src = { add: true, run: 0 };
    r.rerender(<Shell apiLang lang="ja"><Fed /></Shell>);
    await step(1000);
    expect(last()).not.toBe(before);                                   // the new coverage is on screen
    expect(tweenFrames(n)).toBe(0);
  });

  it("a hover does not tween", async () => {
    await mount();
    const before = last(), n = pics.length;
    act(() => setHoverTask("T20260929-01"));
    await step(500);
    expect(last()).not.toBe(before);                                   // the hover repaint happened
    expect(tweenFrames(n)).toBe(0);
  });

  it("a minute with the same coverage does not tween", async () => {
    const r = await mount();
    const n = pics.length;
    r.rerender(<Shell><Fed shift={1} /></Shell>);                       // the snapshot is rebuilt every minute
    await step(500);
    expect(pics.length).toBeGreaterThan(n);
    expect(tweenFrames(n)).toBe(0);
  });

  it("a running session one minute longer tweens", async () => {
    await mount();
    const n = pics.length;
    await poll({ add: false, run: 1 });
    await step(d(DUR.base) + 100);
    expectTween(n);
  });

  it("degrade 2: no tween", async () => {
    localStorage.setItem("wl-degrade", "2");
    await mount();
    const before = last(), n = pics.length;
    await poll({ add: true, run: 0 });
    await step(500);
    expect(last()).not.toBe(before);
    expect(tweenFrames(n)).toBe(0);
  });

  it("unmount mid-tween leaves no frame", async () => {
    const r = await mount();
    const n = pics.length;
    await poll({ add: true, run: 0 });
    await step(60);
    expect(tweenFrames(n)).toBeGreaterThan(0);
    r.unmount();
    const k = pics.length, runs = tweenRuns;
    await step(d(DUR.base) + 100);
    expect(pics.length).toBe(k);
    expect(tweenRuns).toBe(runs);
  });

  it("cached old data → remount → the mount refetch brings new coverage: no tween", async () => {
    const r = await mount();
    const old = last();
    r.rerender(<Shell>{null}</Shell>);                                  // the page left (the cache keeps the answer)
    await step(1000);
    src = { add: true, run: 0 };
    let resolve!: () => void;
    gate = new Promise<void>((res) => { resolve = res; });
    const n = pics.length;
    r.rerender(<Shell><Fed /></Shell>);                                 // back: drawn from the cache first
    await step(50);
    expect(pics.length).toBeGreaterThan(n);
    expect(last()).toBe(old);                                          // the cached (old) picture, before the answer
    const m = pics.length;
    resolve(); gate = null;
    await step(1000);
    expect(pics.length).toBeGreaterThan(m);
    expect(last()).not.toBe(old);                                      // the mount refetch's new coverage
    expect(tweenFrames(n)).toBe(0);
    await step(LIMIT.landed);                                          // positive control: a later poll does tween
    const k = pics.length;
    await poll({ add: true, run: 1 });
    await step(d(DUR.base) + 100);
    expectTween(k);
  });

  it("a redraw mid-tween with the same coverage (another answer, a hover) keeps the tween going", async () => {
    await mount();
    const n = pics.length;
    await poll({ add: true, run: 0 });
    await step(60);
    act(() => setHoverTask("T20260929-01"));                           // a redraw while the tween runs
    const h = pics.length;
    await step(d(DUR.base) + 100);
    const frames = pics.map((p, i) => ({ ...p, i })).filter((p, i) => i >= h && p.raf);
    expect(frames.length).toBeGreaterThan(3);
    const end = pic(frames.at(-1)!.i);
    expect(frames.slice(0, -1).some((f) => pic(f.i) !== end)).toBe(true);   // still in between after the redraw
    expect(tweenFrames(n)).toBeGreaterThan(frames.length);
  });

  it("tracks gone, then back with other coverage: the new canvas's first draw does not tween", async () => {
    const r = await mount();
    const old = last();
    await poll({ add: false, run: 1 });                                // a tween running when the tracks go
    await step(60);
    await poll({ add: false, run: 0, none: true });
    const runs = tweenRuns;
    await step(500);
    expect(tweenRuns).toBe(runs);                                      // its loop went with the canvas
    expect(r.container.querySelector("canvas.dia-cv")).toBeNull();
    const n = pics.length;
    await poll({ add: true, run: 0 });
    await step(d(DUR.base) + 100);
    expect(r.container.querySelector("canvas.dia-cv")).not.toBeNull();
    expect(pics.length).toBeGreaterThan(n);
    expect(tweenFrames(n)).toBe(0);
    expect(last()).not.toBe(old);                                      // the new coverage, not a tween's first frame left behind
    const k = pics.length;                                             // and the new canvas's record works: a poll tweens
    await poll({ add: true, run: 1 });
    await step(d(DUR.base) + 100);
    expectTween(k);
  });

  it("a marked answer mid-tween with new coverage ends it at the end picture, loop gone (O2 review LOW-3)", async () => {
    await mount();
    await poll({ add: true, run: 0 });
    await step(60);
    expect(tweenFrames()).toBeGreaterThan(0);                          // a tween is running
    src = { add: true, run: 30 };                                      // more coverage, in an answer the judgment skips
    await act(async () => { await ownRefetch(() => qc.refetchQueries({ queryKey: ["timeline"] })); });
    const n = pics.length, runs = tweenRuns;
    await step(d(DUR.base) + 100);
    expect(pics.length).toBeGreaterThan(n);                            // drawn again, with the new coverage
    expect(tweenFrames(n)).toBe(0);
    expect(tweenRuns).toBe(runs);
    const end = last();
    act(() => applyWorld("omote"));                                    // a fresh draw of the same data (a world switch
    act(() => applyWorld("ura"));                                      // never tweens): the picture it ended on
    await step(100);
    expect(dots(last())).toEqual(dots(end));
  });

  it("a manual write (setQueryData) that changes coverage does not tween; a poll after its window does (O2 review LOW-7)", async () => {
    await mount();
    const n = pics.length;
    act(() => { qc.setQueryData(["timeline"], { add: true, run: 0 }); });   // a write-through: the user's own change
    await step(d(DUR.base) + 100);
    expect(pics.length).toBeGreaterThan(n);                            // drawn with the new coverage, at once
    expect(tweenFrames(n)).toBe(0);
    await step(LIMIT.landed);
    const k = pics.length;
    await poll({ add: true, run: 1 });
    await step(d(DUR.base) + 100);
    expectTween(k);
  });

  it("a world switch mid-tween ends it: the new world's end picture, no frame after", async () => {
    await mount();
    await poll({ add: true, run: 0 });
    await step(60);
    act(() => applyWorld("omote"));
    const k = pics.length, runs = tweenRuns;
    await step(d(DUR.base) + 100);
    expect(tweenFrames(k)).toBe(0);
    expect(tweenRuns).toBe(runs);                                      // the tween's loop is gone too, not idling to its end
  });
});
