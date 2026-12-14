import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rec } from "./canvas-rec";
import { V2TestProvider } from "./helpers";

// N5-fix (N5 prod audit #5): RunChart draws its own canvas, so N5's wiring in useCanvas never reached it and a language
// round swapped the chart at once. The chart must take the same contract as every useCanvas canvas (motion r2a 设计
// §7.1–7.3): inside a round its redraw for the refetched data fades with the ripple (once), on 里 a redraw that waits on
// a pixel cut stays under the ghost until the cut is in and is then drawn once, reduced motion has neither. Real
// langFade / langHold; the font module's wait is stood in (as dl-useCanvas.test does): RunChart's only cut is fp8-sc
// (its hour digits, whatever the language), so "cold" here means fp8-sc still on its way when the round's redraw runs.

const font = vi.hoisted(() => ({ busy: false, gate: null as Promise<void> | null, asked: [] as string[][] }));
vi.mock("../src/led/fonts", async (orig) => {
  const m = await orig<typeof import("../src/led/fonts")>();
  return {
    ...m,
    pixelFontsLoading: (fams: Iterable<string>) => { const f = [...fams]; font.asked.push(f); return f.includes("fp8-sc") && font.busy ? font.gate : null; },
    pixelFontsInFlight: () => font.busy,
  };
});

import { applyWorld, resetWorldStore } from "../src/world/store";
import { langFadeBegin } from "../src/motion/langFade";
import { langHoldBegin, langRelease } from "../src/motion/langHold";
import { osReduced, setReducedSource } from "../src/motion/tokens";
import { RunChart } from "../src/pages/now/RunChart";
import { scenarioInput } from "../src/predict/scenarios";
import { buildSnapshot } from "../src/predict/snapshot";
import { __resetHoverForTests, setHoverTask } from "../src/ui/hover";

type Anim = { el: Element; kf: Keyframe[]; cancelled: boolean };
let anims: Anim[] = [];
/** One paint of the chart canvas: whether, at that moment, a ghost was over it and it was held at opacity 0. */
let paints: { ghost: boolean; held: boolean }[] = [];
let observed = 0;
let resize: () => void = () => {};   // the chart canvas's newest observer: a new box
let open: () => void = () => {};

const chart = () => document.querySelector<HTMLCanvasElement>("canvas.dia-cv")!;
const held = (el: Element) => anims.some((a) => a.el === el && !a.cancelled && a.kf.length === 2 && a.kf.every((k) => k.opacity === 0));
const holds = () => anims.filter((a) => a.el.classList.contains("dia-cv") && a.kf.length === 2 && a.kf.every((k) => k.opacity === 0)).length;
const revealed = () => anims.some((a) => a.el.hasAttribute("data-ghost") && a.kf[0].opacity === 1);
const ghosts = () => document.querySelectorAll("canvas[data-ghost]").length;
/** The next wait: fp8-sc is on its way; `arrive()` lets it in. */
const hold = () => { font.busy = true; font.gate = new Promise<void>((r) => { open = () => { font.busy = false; r(); }; }); };
const arrive = async () => { await act(async () => { open(); await font.gate; for (let i = 0; i < 5; i++) await Promise.resolve(); }); };
const day = () => buildSnapshot(scenarioInput("day"), 10);   // a new snapshot each call: the refetched data
const view = (snap = day()) => <V2TestProvider><RunChart snap={snap} /></V2TestProvider>;
/** Mounted and settled: RunChart's own font effect (its fontTick redraw once the 8px cut is in) has run. */
async function mount() { const v = render(view()); await act(async () => {}); return v; }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  anims = []; paints = []; observed = 0;
  font.busy = false; font.gate = null; font.asked = [];
  (Element.prototype as unknown as { animate: unknown }).animate = function (this: Element, kf: Keyframe[]) {
    const a: Anim = { el: this, kf, cancelled: false };
    anims.push(a);
    return { finished: new Promise<void>(() => {}), cancel() { a.cancelled = true; } };
  };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 300, height: 100, left: 40, top: 40, right: 340, bottom: 140, x: 40, y: 40, toJSON() {} } as DOMRect);
  // the chart and the ghost / snapshot copies record; <Led> boards and bits()' sampling canvas get none (as in jsdom)
  const r = rec();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement, _t: string, o?: unknown) {
    return o || !(this.classList.contains("dia-cv") || !this.isConnected) ? null : r.ctx;
  } as never);
  // a paint: surface() sizes the canvas before every draw
  const w = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "width")!;
  vi.spyOn(HTMLCanvasElement.prototype, "width", "set").mockImplementation(function (this: HTMLCanvasElement, n: number) {
    if (this.classList.contains("dia-cv")) paints.push({ ghost: ghosts() > 0, held: held(this) });
    w.set!.call(this, n);
  });
  // a ResizeObserver reports the box once on observe(), as browsers do
  vi.stubGlobal("ResizeObserver", class {
    constructor(private cb: ResizeObserverCallback) {}
    observe(t: Element) { observed++; const f = () => this.cb([], this as unknown as ResizeObserver); if (t.classList.contains("dia-cv")) resize = f; f(); }
    unobserve() {}
    disconnect() {}
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  setReducedSource(osReduced);
  resetWorldStore();
  __resetHoverForTests();
});

describe("RunChart fades with the language (N5 audit #5)", () => {
  it("表: the round's redraw for the refetched data fades once, revealed at its ripple time", async () => {
    applyWorld("omote");
    const v = await mount();
    expect(paints.length).toBeGreaterThan(0);
    langFadeBegin();                                                   // setLang
    v.rerender(view());                                                // the refetched snapshot lands
    expect(ghosts()).toBe(1);
    expect(held(chart())).toBe(true);
    expect(revealed()).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(revealed()).toBe(true);
    expect(held(chart())).toBe(false);
    v.rerender(view());                                                // a later redraw in the same round: no second fade
    expect(holds()).toBe(1);
  });

  it("表: under the L3 hold the data wave waits for the hold's end", async () => {
    applyWorld("omote");
    const v = await mount();
    langHoldBegin(); langFadeBegin();
    v.rerender(view());
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(held(chart())).toBe(true);
    expect(revealed()).toBe(false);
    act(() => { langRelease(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(revealed()).toBe(true);
    expect(holds()).toBe(1);
  });

  it("里, the cut still on its way: every paint before the cut is under the ghost, one paint after it, then the fade", async () => {
    applyWorld("ura");
    const v = await mount();
    expect(font.asked.at(-1)).toContain("fp8-sc");                    // the hour digits' cut
    hold();
    const before = paints.length, obs = observed;
    langFadeBegin();
    v.rerender(view());
    expect(observed).toBeGreaterThan(obs);                             // the observer fired on observe(): it must not paint
    const waiting = paints.slice(before);
    expect(waiting.length).toBeGreaterThan(0);
    expect(waiting.every((p) => p.ghost && p.held)).toBe(true);        // no fallback-face frame on screen
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(revealed()).toBe(false);
    expect(held(chart())).toBe(true);
    const n = paints.length;
    await arrive();
    expect(paints.length - n).toBe(1);                                 // drawn once, in the cut
    expect(paints.at(-1)).toEqual({ ghost: true, held: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(revealed()).toBe(true);
    expect(holds()).toBe(1);
  });

  it("reduced motion (turned on inside a round): no fade, no wait", async () => {
    setReducedSource(() => true);
    applyWorld("ura");
    const v = await mount();
    hold();
    const before = paints.length, asked = font.asked.length;
    setReducedSource(osReduced); langFadeBegin(); setReducedSource(() => true);   // a round is open
    v.rerender(view());
    expect(font.asked.length).toBe(asked);                             // not waited for (设计 §7.3 第 0 条)
    expect(ghosts()).toBe(0);
    expect(anims.filter((a) => a.el.classList.contains("dia-cv"))).toHaveLength(0);
    expect(paints.length).toBeGreaterThan(before);                     // drawn at once (fallback face), as today
  });

  it("里: a resize while held paints nothing; the held draw runs once, at the new size, when the cut is in", async () => {
    applyWorld("ura");
    const v = await mount();
    hold();
    langFadeBegin();
    v.rerender(view());
    const n = paints.length;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 420, height: 120, left: 40, top: 40, right: 460, bottom: 160, x: 40, y: 40, toJSON() {} } as DOMRect);
    resize();
    expect(paints.length).toBe(n);
    await arrive();
    expect(paints.length - n).toBe(1);
    expect(chart().width).toBe(420);
  });

  it("unmounted while waiting for the cut: nothing paints after, the ghost goes by the fade's cap", async () => {
    applyWorld("ura");
    const v = await mount();
    hold();
    langFadeBegin();
    v.rerender(view());
    expect(ghosts()).toBe(1);
    const el = chart();
    v.unmount();
    const n = paints.length;
    await arrive();
    expect(paints.length).toBe(n);
    expect(held(el)).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(7000); });   // the fade's cap, d(SETTLE.cap) × 2
    expect(held(el)).toBe(false);
    expect(ghosts()).toBe(0);
  });
});

describe("RunChart: a hover repaint is not a language wave (N5-fix review LOW-1 / LOW-2)", () => {
  const hover = (k: string | null) => act(() => { setHoverTask(k); });
  it("表: a hover right after the click (inside the UI wave's window) repaints with no fade", async () => {
    applyWorld("omote");
    await mount();
    const n = paints.length;
    langFadeBegin();
    hover("T1");
    expect(paints.length).toBeGreaterThan(n);                          // it did repaint (the lifted track)
    expect(ghosts()).toBe(0);
    expect(holds()).toBe(0);
  });
  it("表: hover first, the refetched data late (past the UI wave's window): the data still fades, once", async () => {
    applyWorld("omote");
    const v = await mount();
    langFadeBegin();
    hover("T1");
    hover(null);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });   // past SETTLE.min, inside the cap
    expect(ghosts()).toBe(0);
    v.rerender(view());
    expect(ghosts()).toBe(1);
    expect(holds()).toBe(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(revealed()).toBe(true);
  });
  it("表: after the round's data wave, hovering a row makes no new copy or hold", async () => {
    applyWorld("omote");
    const v = await mount();
    langFadeBegin();
    v.rerender(view());
    expect(holds()).toBe(1);
    const a = anims.length;
    hover("T1");
    hover(null);
    expect(holds()).toBe(1);
    expect(anims.slice(a).filter((x) => x.el.classList.contains("dia-cv") || x.el.hasAttribute("data-ghost"))).toHaveLength(0);
    expect(ghosts()).toBe(1);                                          // still the data wave's one copy
  });
  it("里: a hover while the round's data redraw waits on the cut: no fade of its own; the waiting fade still ends once", async () => {
    applyWorld("ura");
    const v = await mount();
    hold();
    langFadeBegin();
    v.rerender(view());
    expect(holds()).toBe(1);
    hover("T1");
    expect(holds()).toBe(1);
    await arrive();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(revealed()).toBe(true);
    expect(holds()).toBe(1);
    expect(held(chart())).toBe(false);
  });
});
