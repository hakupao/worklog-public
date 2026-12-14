// motion r2b 设计 §7: the 此刻 harvest uptime board. A real QueryClient watched by api/dataChange serves
// /api/machines/runs (the answers are what the test sets), so a remount's, a language switch's or the user's own
// refetch's answer is a marked one, as in the app. Each row canvas gets its own recording context: every clearRect
// starts one picture, and a picture painted inside a requestAnimationFrame callback is a flash frame. A picture is
// read as its 24 slot colours (里: 9 dots a slot, in slot order; 表: one fillRect a slot).
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ownRefetch, watchDataChanges } from "../../src/api/dataChange";
import { keys } from "../../src/api/queries";
import type { MachineRuns } from "../../src/api/types";
import { useApiLang } from "../../src/api/useApiLang";
import { STRINGS } from "../../src/i18n/strings";
import { brighten } from "../../src/led/glow";
import { DUR, LIMIT, d, osReduced, setReducedSource, setSpeedSource } from "../../src/motion/tokens";
import { Uptime } from "../../src/pages/now/Uptime";
import { DEFAULT_PREFS } from "../../src/prefs/defaults";
import type { Lang } from "../../src/prefs/types";
import { V2Context, type V2Ctx } from "../../src/ui/context";
import { C } from "../../src/ui/palette";
import { applyWorld, resetWorldStore } from "../../src/world/store";
import { rec, type Call } from "../canvas-rec";

const TEAL = "#0e7c86", PALE = "#e3e7ec", URA_DIM = "rgba(255,236,214,.08)";
const H = (lit: number[]) => Array.from({ length: 24 }, (_, i) => lit.includes(i));
const MAC = H([0, 1, 2, 10, 11, 20, 21, 22, 23]), WIN = H([3, 4, 5, 6, 22]);
const T0 = "2026-10-02T05:00:00.000Z", T1 = "2026-10-02T05:15:00.000Z", T2 = "2026-10-02T05:30:00.000Z";
const runsOf = (mac = T0, win = T0): MachineRuns[] => [{ name: "macmini", hours: MAC, last_run_at: mac }, { name: "win11", hours: WIN, last_run_at: win }];
/** what /api/machines/runs answers */
let src: unknown = runsOf();
/** while set, the answers wait for it */
let gate: Promise<void> | null = null;

function ApiLang({ lang }: { lang: Lang }) { useApiLang(lang); return null; }
let qc: QueryClient;
function Shell({ lang = "zh", apiLang = false, children }: { lang?: Lang; apiLang?: boolean; children: ReactNode }) {
  const ctx: V2Ctx = { prefs: { ...DEFAULT_PREFS, lang }, lang, setPrefs: () => {}, resetPrefs: () => {}, setLang: () => {} };
  return <QueryClientProvider client={qc}><V2Context.Provider value={ctx}>{apiLang ? <ApiLang lang={lang} /> : null}{children}</V2Context.Provider></QueryClientProvider>;
}

/** One recording per row canvas, in the order the canvases first asked for a context. */
type Rec = { el: HTMLCanvasElement; calls: Call[]; pics: { at: number; raf: boolean }[] };
let recs: Rec[] = [], inRaf = 0, upRuns = 0;
const recOf = (el: Element) => recs.find((r) => r.el === el)!;
const rows = (root: HTMLElement) => [...root.querySelectorAll<HTMLCanvasElement>("canvas.now-up-cv")].map(recOf);
const picCalls = (r: Rec, i: number) => r.calls.slice(r.pics[i].at, r.pics[i + 1]?.at ?? r.calls.length);
/** a picture's 24 slot colours */
function slots(r: Rec, i = r.pics.length - 1): string[] {
  const c = picCalls(r, i);
  const fr = c.filter((x) => x.op === "fillRect");
  if (fr.length) return fr.map((x) => x.fill);
  const fills = c.filter((x) => x.op === "fill");
  return Array.from({ length: fills.length / 9 }, (_, k) => fills[k * 9].fill);
}
const flashFrames = (r: Rec, from = 0) => r.pics.slice(from).filter((p) => p.raf).length;
const step = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function poll(next: unknown) { src = next; await act(async () => { await qc.refetchQueries({ queryKey: keys.machineRuns }); }); }
/** Shell + the board, its first answer in, and every window a first load opens long over. */
async function mount(o: { world?: "ura" | "omote" } = {}) {
  if (o.world) applyWorld(o.world);
  const r = render(<Shell><Uptime /></Shell>);
  await step(LIMIT.landed + 500);
  return r;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"] });
  const raf = window.requestAnimationFrame.bind(window);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { const mine = /pages[\\/]now[\\/]Uptime\./.test(new Error().stack ?? ""); return raf((t) => { inRaf++; if (mine) upRuns++; try { cb(t); } finally { inRaf--; } }); });
  recs = []; inRaf = 0; upRuns = 0; src = runsOf(); gate = null;
  (Element.prototype as unknown as { animate: unknown }).animate = function () { return { finished: new Promise(() => {}), cancel() {}, playState: "running" }; };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ width: 240, height: 12, left: 40, top: 40, right: 280, bottom: 52, x: 40, y: 40, toJSON() {} }) as DOMRect);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    if (!this.classList.contains("now-up-cv") || !this.isConnected) return null;   // the LED sprites: flat discs
    let r = recs.find((x) => x.el === this);
    if (!r) {
      const { ctx, calls } = rec(), mine: Rec = { el: this, calls, pics: [] };
      const clear = ctx.clearRect.bind(ctx);
      ctx.clearRect = (...a: Parameters<CanvasRenderingContext2D["clearRect"]>) => { mine.pics.push({ at: calls.length, raf: inRaf > 0 }); clear(...a); };
      (mine as Rec & { ctx: CanvasRenderingContext2D }).ctx = ctx;
      recs.push(mine);
      r = mine;
    }
    return (r as Rec & { ctx: CanvasRenderingContext2D }).ctx;
  } as never);
  // a ResizeObserver reports the box once on observe(), as browsers do
  vi.stubGlobal("ResizeObserver", class {
    constructor(private cb: ResizeObserverCallback) {}
    observe() { this.cb([], this as unknown as ResizeObserver); }
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    if (gate) await gate;
    const body = String(u).startsWith("/api/machines/runs") ? src : {};
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  watchDataChanges(qc);
});
afterEach(() => {
  qc.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  localStorage.removeItem("wl-degrade");
  setReducedSource(osReduced); setSpeedSource(() => 1);
  act(() => resetWorldStore());
});

/** A flash ran on row `r` since picture `from`: frames whose newest slot is brightened (fully at first, then less),
 *  every other slot as at rest, and the last frame back at rest. */
function expectFlash(r: Rec, from: number, lit: string) {
  const frames = r.pics.map((p, i) => ({ ...p, i })).filter((p, i) => i >= from && p.raf);
  expect(frames.length).toBeGreaterThan(3);
  const rest = slots(r, from);
  const newest = frames.map((f) => slots(r, f.i)[23]);
  expect(newest[0]).toBe(brighten(lit, 1));                          // full at the start (design §13: ~400ms full)
  expect(new Set(newest.slice(0, -1)).size).toBeGreaterThan(2);     // it steps down
  expect(newest.slice(0, -1).every((c) => c !== lit)).toBe(true);
  expect(newest.at(-1)).toBe(lit);                                   // and ends at the slot's own colour
  for (const f of frames) expect(slots(r, f.i).slice(0, 23)).toEqual(rest.slice(0, 23));
}

describe("Uptime board (设计 §7)", () => {
  for (const world of ["ura", "omote"] as const) {
    it(`one row per machine, 24 slots lit as its hours say (${world === "ura" ? "里" : "表"})`, async () => {
      const r = await mount({ world });
      const [mac, win] = rows(r.container);
      expect(rows(r.container)).toHaveLength(2);
      const on = world === "ura" ? C.GREEN : TEAL, off = world === "ura" ? URA_DIM : PALE;
      expect(slots(mac)).toEqual(MAC.map((h) => (h ? on : off)));
      expect(slots(win)).toEqual(WIN.map((h) => (h ? on : off)));
      expect([...r.container.querySelectorAll(".now-up-g .ink")].map((e) => e.textContent)).toEqual(["MAC", "WIN"]);
    });

    it(`a new last_run_at flashes that machine's newest slot once, over d(DUR.glow) (${world === "ura" ? "里" : "表"})`, async () => {
      const r = await mount({ world });
      const [mac, win] = rows(r.container);
      const n = mac.pics.length, w = win.pics.length;
      await poll(runsOf(T1, T0));
      await step(d(DUR.glow) - 300);
      expect(flashFrames(mac, n)).toBeGreaterThan(0);
      expect(slots(mac)[23]).not.toBe(world === "ura" ? C.GREEN : TEAL);   // still lit up near the end
      await step(400);
      expectFlash(mac, n, world === "ura" ? C.GREEN : TEAL);
      expect(flashFrames(win, w)).toBe(0);                              // the other machine did not move
      const done = mac.pics.length, runs = upRuns;
      await step(1000);
      expect(mac.pics.length).toBe(done);                                // then no frame is left
      expect(upRuns).toBe(runs);
    });
  }

  it("first render does not flash", async () => {
    const r = await mount();
    expect(rows(r.container)).toHaveLength(2);
    for (const x of rows(r.container)) { expect(x.pics.length).toBeGreaterThan(0); expect(flashFrames(x)).toBe(0); }
    expect(upRuns).toBe(0);
  });

  it("the same last_run_at again (a poll with no new run) does not flash", async () => {
    const r = await mount();
    await poll(runsOf(T0, T0).map((x) => ({ ...x, hours: [...x.hours] })));   // a new answer, equal data
    await step(d(DUR.glow) + 100);
    expect(rows(r.container).map((x) => flashFrames(x))).toEqual([0, 0]);
    expect(upRuns).toBe(0);
  });

  it("a language switch does not flash: last_run_at unchanged, and a new one in its (marked) refetch neither", async () => {
    applyWorld("ura");
    const r = render(<Shell apiLang><Uptime /></Shell>);
    await step(LIMIT.landed + 500);
    r.rerender(<Shell apiLang lang="ja"><Uptime /></Shell>);
    await step(1000);
    expect(upRuns).toBe(0);
    src = runsOf(T1, T0);
    r.rerender(<Shell apiLang lang="en"><Uptime /></Shell>);
    await step(1000);
    const [mac] = rows(r.container);
    expect(qc.getQueryData<MachineRuns[]>(keys.machineRuns)![0].last_run_at).toBe(T1);   // the new run came in
    expect(flashFrames(mac)).toBe(0);
    expect(upRuns).toBe(0);
    await step(LIMIT.landed);                                          // positive control: a later poll flashes
    const n = mac.pics.length;
    await poll(runsOf(T2, T0));
    await step(d(DUR.glow) + 100);
    expectFlash(mac, n, C.GREEN);
  });

  it("a world switch does not flash", async () => {
    const r = await mount();
    const [mac] = rows(r.container), n = mac.pics.length;
    act(() => applyWorld("omote"));
    await step(d(DUR.glow) + 100);
    expect(mac.pics.length).toBeGreaterThan(n);                        // redrawn in 表
    expect(slots(mac)).toEqual(MAC.map((h) => (h ? TEAL : PALE)));
    expect(flashFrames(mac, n)).toBe(0);
    expect(upRuns).toBe(0);
  });

  it("cached old runs → remount → the mount refetch brings a new last_run_at: no flash", async () => {
    const r = await mount();
    r.rerender(<Shell>{null}</Shell>);                                  // the page left (the cache keeps the answer)
    await step(1000);
    src = runsOf(T1, T1);
    let resolve!: () => void;
    gate = new Promise<void>((res) => { resolve = res; });
    r.rerender(<Shell><Uptime /></Shell>);                              // back: drawn from the cache first
    await step(50);
    const [mac, win] = rows(r.container);
    expect(slots(mac)).toEqual(MAC.map((h) => (h ? C.GREEN : URA_DIM)));   // the cached (old) answer, before the new one
    expect(qc.getQueryData<MachineRuns[]>(keys.machineRuns)![0].last_run_at).toBe(T0);
    const n = mac.pics.length;
    resolve(); gate = null;
    await step(1000);
    expect(qc.getQueryData<MachineRuns[]>(keys.machineRuns)![0].last_run_at).toBe(T1);   // the mount refetch's new run
    expect(flashFrames(mac)).toBe(0);
    expect(flashFrames(win)).toBe(0);
    expect(upRuns).toBe(0);
    await step(LIMIT.landed);                                          // positive control: a later poll flashes
    const k = mac.pics.length;
    await poll(runsOf(T2, T1));
    await step(d(DUR.glow) + 100);
    expect(mac.pics.length).toBeGreaterThan(n);
    expectFlash(mac, k, C.GREEN);
  });

  it("the user's own refetch (ownRefetch) bringing a new last_run_at does not flash; a poll after its window does", async () => {
    const r = await mount();
    const [mac] = rows(r.container);
    src = runsOf(T1, T0);
    await act(async () => { await ownRefetch(() => qc.refetchQueries({ queryKey: keys.machineRuns })); });
    await step(d(DUR.glow) + 100);
    expect(qc.getQueryData<MachineRuns[]>(keys.machineRuns)![0].last_run_at).toBe(T1);
    expect(flashFrames(mac)).toBe(0);
    expect(upRuns).toBe(0);
    await step(LIMIT.landed);
    const k = mac.pics.length;
    await poll(runsOf(T2, T0));
    await step(d(DUR.glow) + 100);
    expectFlash(mac, k, C.GREEN);
  });

  it("reduced(): no flash", async () => {
    setReducedSource(() => true);
    const r = await mount();
    const [mac] = rows(r.container), n = mac.pics.length;
    await poll(runsOf(T1, T0));
    await step(d(DUR.glow) + 100);
    expect(mac.pics.length).toBe(n);
    expect(upRuns).toBe(0);
  });

  it("reduced() turned on mid-flash: the next frame paints the slot at rest, and the loop ends", async () => {
    const r = await mount();
    const [mac] = rows(r.container);
    await poll(runsOf(T1, T0));
    await step(200);
    expect(slots(mac)[23]).toBe(brighten(C.GREEN, 1));                  // flashing
    setReducedSource(() => true);
    const n = mac.pics.length;
    await step(40);
    expect(mac.pics.length).toBe(n + 1);                               // one more frame:
    expect(slots(mac)[23]).toBe(C.GREEN);                              // the slot's own colour
    const runs = upRuns;
    await step(d(DUR.glow));
    expect(mac.pics.length).toBe(n + 1);
    expect(upRuns).toBe(runs);
  });

  it("degrade 3: no flash; degrade 2 still flashes (设计 §3.3)", async () => {
    localStorage.setItem("wl-degrade", "3");
    const r = await mount();
    const [mac] = rows(r.container), n = mac.pics.length;
    await poll(runsOf(T1, T0));
    await step(d(DUR.glow) + 100);
    expect(mac.pics.length).toBe(n);
    expect(upRuns).toBe(0);
    localStorage.setItem("wl-degrade", "2");
    await step(LIMIT.landed);
    const k = mac.pics.length;
    await poll(runsOf(T2, T0));
    await step(d(DUR.glow) + 100);
    expectFlash(mac, k, C.GREEN);
  });

  it("the flash lasts d(DUR.glow): at speed 0.5 it is still on at 1×'s end", async () => {
    setSpeedSource(() => 0.5);
    const r = await mount();
    const [mac] = rows(r.container);
    await poll(runsOf(T1, T0));
    await step(DUR.glow + 200);
    expect(slots(mac)[23]).not.toBe(C.GREEN);
    await step(DUR.glow);
    expect(slots(mac)[23]).toBe(C.GREEN);
  });

  it("unmount mid-flash leaves no frame", async () => {
    const r = await mount();
    await poll(runsOf(T1, T0));
    await step(100);
    expect(upRuns).toBeGreaterThan(0);
    r.unmount();
    const runs = upRuns, pics = recs.map((x) => x.pics.length);
    await step(d(DUR.glow) + 100);
    expect(upRuns).toBe(runs);
    expect(recs.map((x) => x.pics.length)).toEqual(pics);
  });

  it("an answer that is not an array, or only bad rows, hides the board (no title-only board); bad rows beside good ones are skipped", async () => {
    src = { runs: runsOf() };
    const r = await mount();
    expect(r.container.querySelector<HTMLElement>(".now-up")!.hidden).toBe(true);   // nothing to show: no title-only board
    expect(r.container.querySelector(".now-up")!.childElementCount).toBe(0);
    expect(r.container.querySelector(".now-up")!.hasAttribute("data-empty")).toBe(true);
    expect(rows(r.container)).toHaveLength(0);
    await poll([null, { name: 7, hours: MAC }, { name: "x", hours: null, last_run_at: T0 }]);   // only bad rows: hidden too
    await step(100);
    expect(r.container.querySelector<HTMLElement>(".now-up")!.hidden).toBe(true);
    await poll([runsOf()[0], null, { name: 7, hours: MAC }, { name: "x", hours: null, last_run_at: T0 }, { name: "y", last_run_at: T0 }]);
    await step(100);
    expect(r.container.querySelector<HTMLElement>(".now-up")!.hidden).toBe(false);
    expect(rows(r.container)).toHaveLength(1);
    expect(slots(rows(r.container)[0])).toEqual(MAC.map((h) => (h ? C.GREEN : URA_DIM)));
  });

  it("the title and the module name are in all three languages (设计 §7)", async () => {
    expect(STRINGS["now.uptime.title"]).toEqual({ zh: "采集 · 24 小时", ja: "収集 · 24 時間", en: "HARVEST · 24H" });
    expect(STRINGS["mod.now.uptime"]).toEqual({ zh: "采集记录（24 小时）", ja: "収集履歴（24 時間）", en: "Harvest (24 h)" });
    const r = await mount();
    expect(r.container.querySelector(".now-up > .sec .ink")!.textContent).toBe("采集 · 24 小时");
  });
});
