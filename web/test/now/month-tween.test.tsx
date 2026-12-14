// motion r2b 设计 §5.3: the 此刻 month calendar tweens only the days whose hour tier a poll moved — 里 on its canvas (the
// patch brightness between the two tiers), 表 on the DOM cells (their background colour, WAAPI). A real QueryClient
// watched by api/dataChange serves the month's sessions, so a remount's answer is a marked one, as in the app.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../src/api/client";
import { answerJustSkipped, ownRefetch, watchDataChanges } from "../../src/api/dataChange";
import { keys } from "../../src/api/queries";
import type { StatsSession, StatsSessions } from "../../src/api/types";
import { DUR, EASE, LIMIT, d, osReduced, setReducedSource } from "../../src/motion/tokens";
import { TimeStrip } from "../../src/pages/now/TimeStrip";
import { DEFAULT_PREFS } from "../../src/prefs/defaults";
import { V2Context, type V2Ctx } from "../../src/ui/context";
import { applyWorld, resetWorldStore } from "../../src/world/store";
import { rec, type Call } from "../canvas-rec";

const NOW = Date.UTC(2026, 9, 20, 18 - 9, 45);                       // 2026-10-20 18:45 JST
const sess = (id: string, a: string, b: string): StatsSession => ({
  id, machine: "m", agent: "claude-code", task_id: null, started_at: a, ended_at: b, active_minutes: 0, turns: 0, files: 0,
  intervals: [[a, b]], approx: false, tokens: null, subagent_tokens: null, cost_usd: null, cost_partial: false, summary: "",
});
/** The month's answer: 10/02 from 09:00 to `a` (13 → 4h, tier 2), 10/19 (a Monday) from 09:00 to `b` (14 → 5h, tier 2; 17 → 8h, tier 3). */
let src = { a: 13, b: 14 };
let gate: Promise<void> | null = null;
const payload = (from: string, to: string): StatsSessions => ({
  range: { from, to }, day_start: "05:00", plans: [],
  sessions: [
    sess("A", "2026-10-02T09:00:00+09:00", `2026-10-02T${src.a}:00:00+09:00`),
    sess("B", "2026-10-19T09:00:00+09:00", `2026-10-19T${src.b}:00:00+09:00`),
  ],
});
let qc: QueryClient;
function Shell({ children }: { children?: ReactNode }) {
  const ctx: V2Ctx = { prefs: DEFAULT_PREFS, lang: "zh", setPrefs: () => {}, resetPrefs: () => {}, setLang: () => {} };
  return <QueryClientProvider client={qc}><V2Context.Provider value={ctx}>{children}</V2Context.Provider></QueryClientProvider>;
}
const strip = () => <Shell><TimeStrip now={NOW} /></Shell>;

/** The 里 month canvas's pictures (each draw starts with clearRect) and whether a rAF callback painted them. */
/** tweenRuns: rAF callbacks that tween.ts asked for (told apart by the requesting stack) */
let calls: Call[] = [], pics: { at: number; raf: boolean }[] = [], inRaf = 0, tweenRuns = 0;
const pic = (i: number) => calls.slice(pics[i].at, pics[i + 1]?.at ?? calls.length);
const tweenFrames = (from = 0) => pics.slice(from).filter((p) => p.raf).length;
/** 表: the fake WAAPI animations on the day cells */
type Anim = { el: HTMLElement; kf: Keyframe[]; o: KeyframeAnimationOptions; playState: string; cancel: () => void };
let anims: Anim[] = [];
const dayAnims = () => anims.filter((a) => a.el.matches(".day"));
const BG = ["rgba(0, 0, 0, 0)", "rgba(15, 28, 46, 0.07)", "rgba(15, 28, 46, 0.16)", "rgba(15, 28, 46, 0.3)", "rgba(15, 28, 46, 0.5)"];
const step = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function poll(next: Partial<typeof src>) { src = { ...src, ...next }; await act(async () => { await qc.refetchQueries(); }); }
async function mount(world: "ura" | "omote") {
  act(() => applyWorld(world));
  const r = render(strip());
  await step(LIMIT.landed + 500);
  return r;
}
const LV2 = 0.16, LV3 = 0.27;
/** 里: the calls that differ between pictures i and j (same drawing, other alpha) */
const diff = (i: number, j: number) => { const a = pic(i), b = pic(j); expect(a.length).toBe(b.length); return a.map((c, k) => [c, b[k]] as const).filter(([x, y]) => JSON.stringify(x) !== JSON.stringify(y)); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"] });
  const raf = window.requestAnimationFrame.bind(window);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { const mine = /pages[\\/]now[\\/]tween\./.test(new Error().stack ?? ""); return raf((t) => { inRaf++; if (mine) tweenRuns++; try { cb(t); } finally { inRaf--; } }); });
  calls = []; pics = []; inRaf = 0; tweenRuns = 0; anims = []; src = { a: 13, b: 14 }; gate = null;
  vi.spyOn(api, "statsSessions").mockImplementation(async (f, t) => { if (gate) await gate; return payload(f, t); });
  vi.spyOn(api, "tasks").mockResolvedValue([]);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 300, height: 150, left: 40, top: 40, right: 340, bottom: 190, x: 40, y: 40, toJSON() {} } as DOMRect);
  const r = rec();
  calls = r.calls;
  const clear = r.ctx.clearRect.bind(r.ctx);
  r.ctx.clearRect = (...a: Parameters<CanvasRenderingContext2D["clearRect"]>) => { pics.push({ at: calls.length, raf: inRaf > 0 }); clear(...a); };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return this.classList.contains("cal-cv") && this.isConnected ? r.ctx : null;
  } as never);
  vi.stubGlobal("ResizeObserver", class {
    constructor(private cb: ResizeObserverCallback) {}
    observe() { this.cb([], this as unknown as ResizeObserver); }
    unobserve() {}
    disconnect() {}
  });
  (Element.prototype as unknown as { animate: unknown }).animate = function (this: HTMLElement, kf: Keyframe[], o: KeyframeAnimationOptions) {
    const a: Anim = { el: this, kf, o, playState: "running", cancel: () => { a.playState = "idle"; } };
    anims.push(a);
    return { finished: new Promise(() => {}), get playState() { return a.playState; }, cancel: a.cancel };
  };
  // 表's cell colours (v2.css by data-h); while a fade of its own runs, a cell reads its in-between colour, as browsers do
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((el: Element, p?: string | null) => {
    if (!(el instanceof HTMLElement) || !el.matches(".day[data-date]")) return real(el, p);
    const fading = anims.some((a) => a.el === el && a.playState === "running");
    return { backgroundColor: fading ? "rgb(1, 2, 3)" : BG[Number(el.dataset.h)] } as CSSStyleDeclaration;
  });
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  watchDataChanges(qc);
});
afterEach(() => {
  qc.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  setReducedSource(osReduced);
  act(() => resetWorldStore());
});

describe("month calendar tweens the days whose tier moved (设计 §5.3)", () => {
  it("表: only cells whose colour changed animate", async () => {
    const r = await mount("omote");
    expect(r.container.querySelector('.day[data-date="2026-10-19"]')!.getAttribute("data-h")).toBe("2");
    await poll({ b: 17 });                                             // 10/19: 5h → 8h, tier 2 → 3
    await step(100);
    expect(r.container.querySelector('.day[data-date="2026-10-19"]')!.getAttribute("data-h")).toBe("3");
    expect(dayAnims().map((a) => a.el.dataset.date)).toEqual(["2026-10-19"]);
    expect(dayAnims()[0].kf).toEqual([{ backgroundColor: BG[2] }, { backgroundColor: BG[3] }]);
    expect(dayAnims()[0].o).toMatchObject({ duration: d(DUR.base), easing: EASE.out });
    await poll({ a: 14 });                                             // 10/02: 4h → 5h, still tier 2: nothing new
    await step(100);
    expect(dayAnims()).toHaveLength(1);
  });

  for (const world of ["ura", "omote"] as const) {
    it(`first render animates nothing, even when its first answer carries no mark (${world === "ura" ? "里" : "表"})`, async () => {
      // the month's fetch already out when the strip mounts (no mount mark): only "no hours yet" keeps the first answer still
      let open!: () => void;
      gate = new Promise<void>((res) => { open = res; });
      void qc.prefetchQuery({ queryKey: keys.statsSessions("2026-10-01", "2026-10-20"), queryFn: () => api.statsSessions("2026-10-01", "2026-10-20") });
      act(() => applyWorld(world));
      const r = render(strip());
      await step(LIMIT.landed + 100);                                  // the other queries' (marked) mount answers are long over
      expect(r.container.querySelector('.day[data-date="2026-10-19"]')!.getAttribute("data-h")).toBe("0");
      open(); gate = null;
      await step(1000);
      expect(r.container.querySelector('.day[data-date="2026-10-19"]')!.getAttribute("data-h")).toBe("2");
      expect(answerJustSkipped()).toBe(false);
      expect(dayAnims()).toEqual([]);
      expect(tweenFrames()).toBe(0);
    });
  }

  it("表: a cell still fading when the next answer lands is not read mid-fade (no second animation)", async () => {
    await mount("omote");
    await poll({ b: 17 });
    await step(50);                                                    // the 10/19 fade is running
    await poll({ a: 14 });                                             // another answer within d(DUR.base)
    await step(50);
    expect(dayAnims()).toHaveLength(1);
  });

  it("表: a tier that moves again mid-fade fades on from the colour on screen", async () => {
    await mount("omote");
    await poll({ b: 17 });                                             // tier 2 → 3: fading
    await step(50);
    await poll({ b: 20 });                                             // 11h: tier 4, while the first fade runs
    await step(50);
    expect(dayAnims()).toHaveLength(2);
    expect(dayAnims()[0].playState).toBe("idle");                      // the first was cancelled
    expect(dayAnims()[1].kf).toEqual([{ backgroundColor: "rgb(1, 2, 3)" }, { backgroundColor: BG[4] }]);
  });

  it("里: only days whose tier moved are drawn between tiers", async () => {
    await mount("ura");
    const n = pics.length;
    await poll({ b: 17 });
    await step(d(DUR.base) + 100);
    const frames = pics.map((p, i) => ({ ...p, i })).filter((p, i) => i >= n && p.raf);
    expect(frames.length).toBeGreaterThan(3);
    const first = n, end = frames.at(-1)!.i;
    const moved = diff(first, end);
    expect(moved.length).toBeGreaterThan(0);
    expect(moved.every(([a, b]) => a.alpha === LV2 && b.alpha === LV3)).toBe(true);   // one patch, tier 2 → 3; 10/02 stays
    const mid = frames.slice(0, -1).map((f) => diff(f.i, end)).find((x) => x.length > 0)!;
    expect(mid.every(([a, b]) => a.alpha > LV2 && a.alpha < LV3 && b.alpha === LV3)).toBe(true);
    expect(mid.length).toBe(moved.length);                             // the same dots, in between
    const done = pics.length;
    await step(500);
    expect(pics.length).toBe(done);
  });

  it("里: a redraw mid-tween that moves no tier keeps the tween going", async () => {
    await mount("ura");
    await poll({ b: 17 });
    await step(60);
    await poll({ a: 14 });                                             // 10/02 within its tier: a redraw, no tier moved
    const h = pics.length;
    await step(d(DUR.base) + 100);
    const frames = pics.map((p, i) => ({ ...p, i })).filter((p, i) => i >= h && p.raf);
    expect(frames.length).toBeGreaterThan(2);
    expect(frames.slice(0, -1).some((f) => diff(f.i, frames.at(-1)!.i).length > 0)).toBe(true);
  });

  it("a world switch does not tween, even when the tier moved while the other world was on", async () => {
    await mount("ura");
    act(() => applyWorld("omote"));
    await step(300);
    await poll({ b: 17 });                                             // 表 rightly fades it
    await step(300);
    expect(dayAnims()).toHaveLength(1);
    const n = pics.length;
    act(() => applyWorld("ura"));
    await step(500);
    expect(pics.length).toBeGreaterThan(n);
    expect(tweenFrames(n)).toBe(0);                                    // 里's record was from before 表
    await poll({ b: 14 });                                             // 里 rightly tweens it back
    await step(300);
    const k = dayAnims().length;
    act(() => applyWorld("omote"));
    await step(300);
    expect(dayAnims().length).toBe(k);                                 // 表's record was from before 里
  });

  it("里: a world switch or an unmount mid-tween leaves no frame", async () => {
    const r = await mount("ura");
    await poll({ b: 17 });
    await step(60);
    expect(tweenFrames()).toBeGreaterThan(0);
    act(() => applyWorld("omote"));
    const n = pics.length, runs = tweenRuns;
    await step(d(DUR.base) + 100);
    expect(tweenFrames(n)).toBe(0);
    expect(tweenRuns).toBe(runs);                                      // its loop is gone, not idling to its end
    act(() => applyWorld("ura"));
    await step(300);
    await poll({ b: 14 });
    await step(60);
    const k = tweenFrames();
    expect(k).toBeGreaterThan(0);
    const runs2 = tweenRuns;
    r.unmount();
    await step(d(DUR.base) + 100);
    expect(tweenFrames()).toBe(k);
    expect(tweenRuns).toBe(runs2);
  });

  it("里: a marked answer mid-tween that moves a tier ends it at the end picture, loop gone", async () => {
    await mount("ura");
    await poll({ b: 17 });
    await step(60);
    src = { ...src, b: 20 };                                           // tier 4, in an answer the judgment skips
    await act(async () => { await ownRefetch(() => qc.refetchQueries()); });
    const n = pics.length, runs = tweenRuns;
    await step(d(DUR.base) + 100);
    expect(tweenFrames(n)).toBe(0);
    expect(tweenRuns).toBe(runs);
    expect(pic(pics.length - 1).some((c) => c.alpha === 0.4)).toBe(true);   // LV[4], at once
  });

  for (const world of ["ura", "omote"] as const) {
    it(`a manual write (setQueryData) that moves a tier does not animate; a poll after its window does (${world === "ura" ? "里" : "表"}, O2 review LOW-7)`, async () => {
      const r = await mount(world);
      const q = qc.getQueryCache().findAll({ queryKey: ["stats-sessions"] }).at(-1)!;
      const [, from, to] = q.queryKey as [string, string, string];
      const n = pics.length, a = anims.length;
      src = { ...src, b: 17 };
      act(() => { qc.setQueryData(q.queryKey, payload(from, to)); });   // a write-through: the user's own change
      await step(d(DUR.base) + 100);
      expect(r.container.querySelector('.day[data-date="2026-10-19"]')!.getAttribute("data-h")).toBe("3");
      expect(tweenFrames(n)).toBe(0);
      expect(anims.slice(a).filter((x) => x.el.matches(".day"))).toEqual([]);
      await step(LIMIT.landed);
      const k = pics.length, b = anims.length;
      await poll({ b: 14 });
      await step(d(DUR.base) + 100);
      if (world === "ura") expect(tweenFrames(k)).toBeGreaterThan(3);
      else expect(anims.slice(b).filter((x) => x.el.matches(".day"))).toHaveLength(1);
    });
  }

  it("reduced(): no animate, end picture at once", async () => {
    setReducedSource(() => true);
    const o = await mount("omote");
    await poll({ b: 17 });
    await step(300);
    expect(o.container.querySelector('.day[data-date="2026-10-19"]')!.getAttribute("data-h")).toBe("3");
    expect(dayAnims()).toEqual([]);
    o.unmount();
    src = { a: 13, b: 14 };
    await mount("ura");
    const n = pics.length;
    await poll({ b: 17 });
    await step(300);
    expect(pics.length).toBeGreaterThan(n);
    expect(tweenFrames(n)).toBe(0);
    expect(pic(pics.length - 1).some((c) => c.alpha === LV3)).toBe(true);
  });

  for (const world of ["ura", "omote"] as const) {
    it(`cached old hours → remount → the mount refetch moves a tier: no animate (${world === "ura" ? "里" : "表"})`, async () => {
      const r = await mount(world);
      r.rerender(<Shell />);                                           // the page left (the cache keeps the month)
      await step(1000);
      src = { ...src, b: 17 };
      let open!: () => void;
      gate = new Promise<void>((res) => { open = res; });
      const n = pics.length, a = anims.length;
      r.rerender(strip());                                             // back: drawn from the cached month first
      await step(50);
      expect(r.container.querySelector('.day[data-date="2026-10-19"]')!.getAttribute("data-h")).toBe("2");
      open(); gate = null;
      await step(1000);
      expect(r.container.querySelector('.day[data-date="2026-10-19"]')!.getAttribute("data-h")).toBe("3");
      expect(tweenFrames(n)).toBe(0);
      expect(anims.slice(a).filter((x) => x.el.matches(".day"))).toEqual([]);
      await step(LIMIT.landed);                                        // positive control: a later poll does tween
      const k = pics.length, b = anims.length;
      await poll({ b: 14 });
      await step(d(DUR.base) + 100);
      if (world === "ura") expect(tweenFrames(k)).toBeGreaterThan(3);
      else expect(anims.slice(b).filter((x) => x.el.matches(".day"))).toHaveLength(1);
    });
  }
});
