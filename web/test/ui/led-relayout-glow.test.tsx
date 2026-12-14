// O1 review r1, Open Question (MEDIUM): does a ResizeObserver relayout (ui/Led.tsx relayout: resize + a plain set
// of the same text) end a running glow after one frame? The case it names: a `fit` 里 board whose new value is wider
// ("9" → "10"), so the paint itself sets the canvas's width, and its parent's observer reports a new box a frame later.
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchDataChanges } from "../../src/api/dataChange";
import { Board } from "../../src/led/board";
import { DUR } from "../../src/motion/tokens";
import { DEFAULT_PREFS } from "../../src/prefs/defaults";
import { V2Context, type V2Ctx } from "../../src/ui/context";
import { Led } from "../../src/ui/Led";
import { applyWorld } from "../../src/world/store";
import { rec } from "../canvas-rec";

// every string lights a solid block 2 columns per character (jsdom has no canvas to draw the pixel font)
vi.mock("../../src/led/bits", () => ({
  bits: (text: string, size: number) => ({ w: Array.from(text).length * 2, h: size, on: new Uint8Array(Array.from(text).length * 2 * size).fill(1) }),
  __clearBitsCache: () => {},
}));

let qc: QueryClient;
const src: Record<string, string> = {};
function Q({ k }: { k: string }) {
  const q = useQuery({ queryKey: [k], queryFn: async () => ({ t: src[k] }) });
  return <div className={k}><Led text={q.data?.t ?? "--"} fit /></div>;
}
const ctx: V2Ctx = { prefs: { ...DEFAULT_PREFS, lang: "zh" }, lang: "zh", setPrefs: () => {}, resetPrefs: () => {}, setLang: () => {} };
const view = () => <QueryClientProvider client={qc}><V2Context.Provider value={ctx}><Q k="a" /></V2Context.Provider></QueryClientProvider>;
const step = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

/** every observer's callback: "the parent's box changed" */
let observers: (() => void)[] = [];
let boards: Board[] = [];
type Fx = { glowCells: Set<number> | null };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"] });
  observers = []; boards = [];
  // a canvas's box is the width its style says (a fit board sets it); 30px tall
  vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLCanvasElement) {
    const w = parseFloat(this.style.width) || 40;
    return { left: 0, top: 0, width: w, height: 30, right: w, bottom: 30, x: 0, y: 0, toJSON() {} } as DOMRect;
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => rec().ctx as never);
  const set = Board.prototype.set;
  vi.spyOn(Board.prototype, "set").mockImplementation(function (this: Board, ...a) { if (!boards.includes(this)) boards.push(this); return set.apply(this, a); });
  // a ResizeObserver reports the box once on observe(), as browsers do; observers[i]() reports a new one
  vi.stubGlobal("ResizeObserver", class {
    constructor(private cb: ResizeObserverCallback) {}
    observe() { const f = () => this.cb([], this as unknown as ResizeObserver); observers.push(f); f(); }
    unobserve() {}
    disconnect() {}
  });
  (Element.prototype as unknown as { animate: unknown }).animate = function () { return { finished: new Promise(() => {}), cancel() {}, playState: "running" }; };
  (Element.prototype as unknown as { getAnimations: unknown }).getAnimations = () => [];
  applyWorld("ura");
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  watchDataChanges(qc);
});
afterEach(() => {
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  delete (Element.prototype as unknown as { getAnimations?: unknown }).getAnimations;
  qc.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a relayout during the glow (O1 review r1 Open Question)", () => {
  it("a fit board grows with its new value; its parent's observer relayouts it: the glow runs its full length", async () => {
    src.a = "9";
    render(view());
    await step(1500);                                                  // first answer, the entrance roll, settled
    const b = boards[0];
    const before = b.cv.style.width;
    src.a = "10";
    await act(async () => { await qc.refetchQueries({ queryKey: ["a"] }); });
    await step(50);
    expect(b.cv.style.width).not.toBe(before);                         // the paint widened the canvas
    expect((b as unknown as Fx).glowCells).not.toBeNull();
    const sets = vi.mocked(Board.prototype.set).mock.calls.length;
    for (const o of observers) o();                                    // the parent's box changed
    await step(50);                                                    // the relayout's frame
    expect(vi.mocked(Board.prototype.set).mock.calls.length).toBeGreaterThan(sets);   // relayout did run its set
    expect((b as unknown as Fx).glowCells).not.toBeNull();             // and the glow is still on
    await step(DUR.glow);
    expect((b as unknown as Fx).glowCells).toBeNull();                 // ends by its own time
  });
});
