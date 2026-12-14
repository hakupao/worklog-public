// motion r2b 设计 §7「高度」(user 11/16): the uptime board shows only when the 此刻 side column has room for it with
// RunRows / NextRows / PlanRows each keeping one visible row. jsdom has no layout, so a small layout engine stands in
// for the browser's: getBoundingClientRect answers from the side's height, the fixed modules, and whether the board is
// shown (a shown board takes its height out of the 今日安排 rows box, as the real flex column does). The side, its
// modules and the plan rows are stand-ins with the real class names; the board is the real one. The board's machine
// rows are as high as the browser makes them: 里 16px (the label board's canvas); 表 the label's ink twin at
// line-height 1.25 (18.75px) once its text is in, else only as high as v2.css lets an empty one be (O4 review HIGH-1:
// the text arrives in a passive effect, after the layout effect that measures).
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchDataChanges } from "../../src/api/dataChange";
import { keys } from "../../src/api/queries";
import type { MachineRuns } from "../../src/api/types";
import { DUR, LIMIT, d } from "../../src/motion/tokens";
import { Uptime } from "../../src/pages/now/Uptime";
import { DEFAULT_PREFS } from "../../src/prefs/defaults";
import { V2Context, type V2Ctx } from "../../src/ui/context";
import { applyWorld, resetWorldStore } from "../../src/world/store";

const ROW = 30, RUN = 124, NEXT = 145, HEAD = 37, INFO = 48, COST = 68, MORE = 30;
const URA_ROW = 16, OMOTE_ROW = 18.75, CANVAS_ROW = 12;
/** v2.css gives an empty 表 label its filled height (O4 review HIGH-1) */
const EMPTY_LABEL_FULL = readFileSync("src/styles/v2.css", "utf8").includes("html.v2[data-world=omote] .now-up .now-up-g>.ink{min-height:1.25em}");
/** the board's [data-mod] box with k machine rows, labels in: 7px padding, 37px title, 6px gap, the rows 4px apart */
const BOARD = (k: number, w: "ura" | "omote" = "ura") => 7 + 37 + 6 + k * (w === "omote" ? OMOTE_ROW : URA_ROW) + (k - 1) * 4;
/** what the other modules need with one plan row kept (and its 还有 N 条 line): 482 */
const OTHERS = RUN + NEXT + HEAD + ROW + MORE + INFO + COST;

let S = 600;                  // the side column's height
let planItems = 6;            // 今日安排's items: the box holds at most 4; a "more" line when there are more than 4
let run = RUN;                // RunRows' height (a running session more makes it taller)
let grow = 0;                 // the board grown after it was first measured (a late font, a taller label)
let planShown = true;         // 表 can hide 今日安排 (now.plan): then .dep is the block that gives way (O4 review LOW-1)
const T0 = "2026-10-02T05:00:00.000Z", T1 = "2026-10-02T05:15:00.000Z";
const H = Array.from({ length: 24 }, (_, i) => i % 3 === 0);
const runsOf = (k: number, at = T0): MachineRuns[] => ["macmini", "win11", "studio-dev"].slice(0, k).map((name) => ({ name, hours: H, last_run_at: at }));
let src: unknown = runsOf(2);
/** while set, the answers wait for it */
let gate: Promise<void> | null = null;

let qc: QueryClient;
function Side({ children }: { children: ReactNode }) {
  const inBox = Math.min(planItems, 4);
  return (
    <aside className="side">
      <section className="dep">
        <div data-mod="now.run" />
        <div data-mod="now.next" />
        {planShown && <div data-mod="now.plan">
          <div className="plan">
            <div className="sec" />
            <div className="plan-rows">{Array.from({ length: inBox }, (_, i) => <div key={i} className="row prow" />)}</div>
            {planItems > 4 && <div className="row prow more" />}
          </div>
        </div>}
      </section>
      <div data-mod="now.info" />
      <div data-mod="now.cost" />
      <div data-mod="now.uptime">{children}</div>
    </aside>
  );
}
function Shell({ children }: { children: ReactNode }) {
  const ctx: V2Ctx = { prefs: DEFAULT_PREFS, lang: "zh", setPrefs: () => {}, resetPrefs: () => {}, setLang: () => {} };
  return <QueryClientProvider client={qc}><V2Context.Provider value={ctx}><Side>{children}</Side></V2Context.Provider></QueryClientProvider>;
}

/** The stand-in layout: the board (when shown) and the more line come out of the plan rows box first. */
function boardNow(shown: Element): number {
  const omote = document.documentElement.dataset.world === "omote";
  const labels = [...shown.querySelectorAll(".now-up-g>.ink")];
  const k = shown.querySelectorAll("canvas.now-up-cv").length;
  const rowH = (i: number) => (!omote ? URA_ROW : labels[i]?.textContent || EMPTY_LABEL_FULL ? OMOTE_ROW : CANVAS_ROW);
  return 7 + 37 + 6 + Array.from({ length: k }, (_, i) => rowH(i)).reduce((a, b) => a + b, 0) + (k - 1) * 4 + grow;
}
function layout(root: Element) {
  const up = root.querySelector('[data-mod="now.uptime"]');
  const shown = up?.querySelector(".now-up:not([hidden])");
  const board = shown ? boardNow(shown) : 0;
  const more = planShown && root.querySelector(".plan .row.prow.more") ? MORE : 0;
  const natural = Math.min(planItems, 4) * ROW;
  const head = planShown ? HEAD : 0;
  const box = planShown ? Math.max(0, Math.min(natural, S - (run + NEXT + head + more + INFO + COST) - board)) : 0;
  // the flex column squeezes .dep below its content (its blocks overflow it, clipped) when nothing else gives way
  const dep = Math.max(0, Math.min(run + NEXT + head + box + more, S - INFO - COST - board));
  return { board, more, box, dep };
}
function heightOf(el: Element): number | null {
  const side = el.closest(".side");
  if (!side) return null;
  const L = layout(side), m = (el as HTMLElement).dataset?.mod;
  if (el === side) return S;
  if (el.classList.contains("dep")) return L.dep;
  if (m === "now.run") return run;
  if (m === "now.next") return NEXT;
  if (m === "now.plan") return HEAD + L.box + L.more;
  if (m === "now.info") return INFO;
  if (m === "now.cost") return COST;
  if (m === "now.uptime") return L.board;
  if (el.classList.contains("plan-rows")) return L.box;
  if (el.classList.contains("prow")) return ROW;
  if (el.classList.contains("sec") && el.closest(".plan")) return HEAD;
  return null;
}
const box = (h: number) => ({ width: 240, height: h, left: 40, top: 40, right: 280, bottom: 40 + h, x: 40, y: 40, toJSON() {} }) as DOMRect;

/** every ResizeObserver the code made, with what it observes: a size change reaches only the observers of the
 *  elements that changed (by default the side column itself: a window resize) */
let observers: { cb: ResizeObserverCallback; self: ResizeObserver; live: boolean; targets: Set<Element> }[] = [];
const fireRO = (changed?: Element[]) => act(() => {
  const els = changed ?? [...document.querySelectorAll(".side")];
  for (const o of observers.filter((x) => x.live && els.some((e) => x.targets.has(e)))) o.cb([], o.self);
});
const step = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const board = (root: HTMLElement) => root.querySelector<HTMLElement>(".now-up")!;
const isShown = (root: HTMLElement) => !board(root).hidden;
let upRuns = 0;

async function mount() {
  const r = render(<Shell><Uptime /></Shell>);
  await step(LIMIT.landed + 500);
  return r;
}
async function poll(next: unknown) { src = next; await act(async () => { await qc.refetchQueries({ queryKey: keys.machineRuns }); }); }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"] });
  const raf = window.requestAnimationFrame.bind(window);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { if (/pages[\\/]now[\\/]Uptime\./.test(new Error().stack ?? "")) upRuns++; return raf(cb); });
  S = 600; planItems = 6; src = runsOf(2); observers = []; upRuns = 0; gate = null; run = RUN; grow = 0; planShown = true;
  (Element.prototype as unknown as { animate: unknown }).animate = function () { return { finished: new Promise(() => {}), cancel() {}, playState: "running" }; };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) { return box(heightOf(this) ?? 12); });
  vi.stubGlobal("ResizeObserver", class {
    o: { cb: ResizeObserverCallback; self: ResizeObserver; live: boolean; targets: Set<Element> };
    constructor(cb: ResizeObserverCallback) { this.o = { cb, self: this as unknown as ResizeObserver, live: true, targets: new Set() }; observers.push(this.o); }
    observe(el: Element) { this.o.targets.add(el); this.o.cb([], this.o.self); }
    unobserve(el: Element) { this.o.targets.delete(el); }
    disconnect() { this.o.live = false; this.o.targets.clear(); }
  });
  vi.stubGlobal("fetch", vi.fn(async () => { if (gate) await gate; return new Response(JSON.stringify(src), { status: 200, headers: { "Content-Type": "application/json" } }); }));
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  watchDataChanges(qc);
});
afterEach(() => {
  qc.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  act(() => resetWorldStore());
});

describe("Uptime board: only when the side column has room (设计 §7「高度」, user 11/16)", () => {
  it("shown when it fits with one plan row kept: exactly at the edge, and above it", async () => {
    S = OTHERS + BOARD(2);
    const r = await mount();
    expect(isShown(r.container)).toBe(true);
    expect(r.container.querySelectorAll("canvas.now-up-cv")).toHaveLength(2);
    expect(layout(r.container).box).toBe(ROW);                           // the one plan row it leaves
  });

  it("not rendered when it would leave no plan row: an empty hidden section, no rows, no canvases, no flash", async () => {
    S = OTHERS + BOARD(2) - 1;
    const r = await mount();
    const b = board(r.container);
    expect(b.hidden).toBe(true);
    expect(b.childElementCount).toBe(0);
    expect(b.hasAttribute("data-empty")).toBe(false);                   // hidden for room: never folds its column
    expect(layout(r.container).box).toBe(Math.min(4 * ROW, S - (OTHERS - ROW)));   // the plan rows keep the room
    await poll(runsOf(2, T1));
    await step(d(DUR.glow) + 100);
    expect(board(r.container).childElementCount).toBe(0);
    expect(upRuns).toBe(0);
  });

  it("a cold load does not show a title-only board before the first answer, then take it away (1920 × 873 里)", async () => {
    S = OTHERS + BOARD(2) - 1;                                           // the title alone (BOARD(0)) would fit; two rows do not
    expect(OTHERS + BOARD(0)).toBeLessThanOrEqual(S);
    let resolve!: () => void;
    gate = new Promise<void>((res) => { resolve = res; });
    const r = render(<Shell><Uptime /></Shell>);
    const seen: boolean[] = [];
    for (let i = 0; i < 5; i++) { await step(100); await fireRO(); seen.push(isShown(r.container)); }
    expect(seen).toEqual([false, false, false, false, false]);           // nothing while the answer is out
    resolve(); gate = null;
    for (let i = 0; i < 5; i++) { await step(100); await fireRO(); seen.push(isShown(r.container)); }
    expect(seen.slice(5)).toEqual([false, false, false, false, false]);
    expect(qc.getQueryData<MachineRuns[]>(keys.machineRuns)).toHaveLength(2);
  });

  it("…and where the rows fit, the board appears once with its rows (no title-only frame first)", async () => {
    S = 640;
    let resolve!: () => void;
    gate = new Promise<void>((res) => { resolve = res; });
    const r = render(<Shell><Uptime /></Shell>);
    await step(200);
    expect(isShown(r.container)).toBe(false);
    resolve(); gate = null;
    await step(200);
    expect(isShown(r.container)).toBe(true);
    expect(r.container.querySelectorAll("canvas.now-up-cv")).toHaveLength(2);
  });

  it("表: machine labels whose text lands after the measuring pass do not change the decision (O4 review HIGH-1)", async () => {
    applyWorld("omote");
    S = OTHERS + BOARD(2, "omote") - 1;                                  // fits with empty labels, not with them filled
    expect(OTHERS + 7 + 37 + 6 + 2 * CANVAS_ROW + 4).toBeLessThanOrEqual(S);
    const r = render(<Shell><Uptime /></Shell>);
    const mod = () => [...r.container.querySelectorAll('[data-mod="now.uptime"]')];
    const seen: boolean[] = [];
    for (let i = 0; i < 12; i++) { await step(100); seen.push(isShown(r.container)); await fireRO(mod()); seen.push(isShown(r.container)); }
    expect(seen.every((x) => !x)).toBe(true);                            // never shown, not even for a frame
  });

  it("表: where the filled board fits, it shows once and stays (labels filling in do not hide it)", async () => {
    applyWorld("omote");
    S = OTHERS + BOARD(2, "omote");
    const r = render(<Shell><Uptime /></Shell>);
    const seen: boolean[] = [];
    for (let i = 0; i < 12; i++) { await step(100); seen.push(isShown(r.container)); await fireRO([r.container.querySelector('[data-mod="now.uptime"]')!]); }
    expect(seen.slice(seen.indexOf(true))).toEqual(Array(seen.length - seen.indexOf(true)).fill(true));
    expect([...r.container.querySelectorAll(".now-up-g>.ink")].map((e) => e.textContent)).toEqual(["MAC", "WIN"]);   // the labels did fill in
  });

  it("a world switch re-measures: hidden in 表 (taller rows), shown in 里, hidden again in 表", async () => {
    applyWorld("omote");
    S = OTHERS + BOARD(2, "ura") + 2;                                    // 里's board fits, 表's does not
    expect(OTHERS + BOARD(2, "omote")).toBeGreaterThan(S);
    const r = await mount();
    expect(isShown(r.container)).toBe(false);
    act(() => applyWorld("ura"));
    await step(100);
    expect(isShown(r.container)).toBe(true);
    act(() => applyWorld("omote"));
    await step(100);
    await fireRO([r.container.querySelector('[data-mod="now.uptime"]')!]);
    expect(isShown(r.container)).toBe(false);
  });

  it("a list above growing re-decides through its own size change (RunRows one session taller)", async () => {
    S = OTHERS + BOARD(2) + 10;
    const r = await mount();
    expect(isShown(r.container)).toBe(true);
    run += 40;                                                           // no render of the board: only sizes change
    await fireRO([r.container.querySelector('[data-mod="now.run"]')!, r.container.querySelector(".plan-rows")!]);
    expect(isShown(r.container)).toBe(false);
  });

  it("the board growing after its first measurement re-decides (the height is re-read while it shows)", async () => {
    S = OTHERS + BOARD(2) + 10;
    const r = await mount();
    expect(isShown(r.container)).toBe(true);
    grow = 30;
    await fireRO([r.container.querySelector('[data-mod="now.uptime"]')!]);
    expect(isShown(r.container)).toBe(false);
  });

  for (const [name, d0] of [["just does not fit", -1], ["just fits", 0]] as const) {
    it(`表 with 今日安排 hidden: .dep gives way, the decision still does not depend on the board (${name}, O4 review LOW-1)`, async () => {
      planShown = false;
      S = RUN + NEXT + INFO + COST + BOARD(2) + d0;
      const r = await mount();
      const seen: boolean[] = [];
      for (let i = 0; i < 4; i++) { await fireRO(); await step(20); seen.push(isShown(r.container)); }
      expect(seen).toEqual(Array(4).fill(d0 >= 0));
    });
  }

  it("its [data-mod] box collapses with it (no padding left behind)", () => {
    const css = readFileSync("src/styles/v2.css", "utf8");
    expect(css).toContain('html.v2 .now .side>[data-mod]:has(>.now-up[hidden]){display:none}');
  });

  it("a resize re-decides: taller → shown, shorter → gone", async () => {
    S = 500;
    const r = await mount();
    expect(isShown(r.container)).toBe(false);
    S = 700; await fireRO();
    expect(isShown(r.container)).toBe(true);
    S = 520; await fireRO();
    expect(isShown(r.container)).toBe(false);
  });

  for (const [name, s] of [["just fits", OTHERS + BOARD(2)], ["just does not fit", OTHERS + BOARD(2) - 1], ["fits with room", 640], ["far too short", 300]] as const) {
    it(`no flicker (${name}): re-deciding after its own show / hide keeps the answer`, async () => {
      S = s;
      const r = await mount();
      const first = isShown(r.container), seen: boolean[] = [];
      for (let i = 0; i < 6; i++) { await fireRO(); await step(20); seen.push(isShown(r.container)); }
      expect(seen).toEqual(Array(6).fill(first));
      expect(first).toBe(s >= OTHERS + BOARD(2));
    });
  }

  it("the machine count re-decides: 2 rows fit, 3 do not; back to 2 shows it again", async () => {
    S = OTHERS + BOARD(2) + 8;                                          // between BOARD(2) and BOARD(3)
    const r = await mount();
    expect(isShown(r.container)).toBe(true);
    await poll(runsOf(3));
    await step(100);
    expect(isShown(r.container)).toBe(false);
    await poll(runsOf(2));
    await step(100);
    expect(isShown(r.container)).toBe(true);
    expect(r.container.querySelectorAll("canvas.now-up-cv")).toHaveLength(2);
  });

  it("a 还有 N 条 line that keeping one row would bring counts too", async () => {
    planItems = 2;                                                       // both fit now: no more line yet
    S = OTHERS + BOARD(2) - 1;                                           // the board fits only if the more line is forgotten
    const r = await mount();
    expect(isShown(r.container)).toBe(false);
  });

  it("re-decides on every render too (the page re-renders each minute and with each answer)", async () => {
    S = 500;
    const r = await mount();
    expect(isShown(r.container)).toBe(false);
    S = 700;                                                             // no resize callback: a re-render alone
    r.rerender(<Shell><Uptime /></Shell>);
    await step(20);
    expect(isShown(r.container)).toBe(true);
  });
});
