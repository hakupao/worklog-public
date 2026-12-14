import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { Board } from "../src/led/board";
import * as fonts from "../src/led/fonts";
import { beginOpening, swapIntent } from "../src/motion/intent";
import { navigate, pageMountedHere } from "../src/motion/page";
import { Led } from "../src/ui/Led";
import { applyWorld } from "../src/world/store";
import { V2TestProvider } from "./helpers";

const fx = vi.hoisted(() => ({ enter: vi.fn(), swapIn: vi.fn() }));
vi.mock("../src/ink/fx", async (orig) => ({ ...(await orig<typeof import("../src/ink/fx")>()), enter: fx.enter }));
vi.mock("../src/motion/swap", () => ({ swapIn: fx.swapIn }));

const flush = () => new Promise((r) => setTimeout(r, 0));
// concrete mock types: `ReturnType<typeof vi.spyOn>` picks an overload that differs between installs (CI saw implicit any)
let set: MockInstance<Board["set"]>, retime: MockInstance<Board["retime"]>;
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }));
  set = vi.spyOn(Board.prototype, "set");
  retime = vi.spyOn(Board.prototype, "retime");
  fx.enter.mockClear(); fx.swapIn.mockClear();
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const firstSet = () => set.mock.calls.find((c: unknown[]) => c[1] && (c[1] as { animate?: boolean }).animate !== false)?.[1];

describe("<Led> entrance (§4 短入场)", () => {
  it("里 inside the app opening: the full ignition (flicker from blank)", async () => {
    beginOpening();
    render(<V2TestProvider><Led text="作業記録" /></V2TestProvider>);
    await flush();
    expect(firstSet()).toMatchObject({ fx: "flicker", fromBlank: true });
    expect(retime).not.toHaveBeenCalled();
  });
  it("里 after the opening (a drawer opening): rolls in from blank at once, its start waits for the row-order stagger", async () => {
    render(<V2TestProvider><Led text="作業記録" /></V2TestProvider>);
    await flush();
    expect(firstSet()).toMatchObject({ fx: "roll", fromBlank: true, dur: 260 });
    await waitFor(() => expect(retime).toHaveBeenCalledWith(180));      // jsdom: every rect is 0 → not visible → max
  });
  it("里 on screen: the first in row order starts at 0", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue({ top: 10, left: 10, width: 20, height: 10, bottom: 20, right: 30, x: 10, y: 10, toJSON() {} } as DOMRect);
    render(<V2TestProvider><Led text="作業記録" /></V2TestProvider>);
    await flush();
    await waitFor(() => expect(retime).toHaveBeenCalledWith(0));
  });
  it("表 inside the opening: the ink rises (enter); after it: swapIn(ink, 表, 0, rank)", async () => {
    applyWorld("omote");
    beginOpening();
    const a = render(<V2TestProvider><Led text="作業記録" /></V2TestProvider>);
    await flush();
    expect(fx.enter).toHaveBeenCalledTimes(1);
    expect(fx.swapIn).not.toHaveBeenCalled();
    a.unmount();
    const { __resetIntentForTests } = await import("../src/motion/intent");
    __resetIntentForTests();
    const { container } = render(<V2TestProvider><Led text="作業記録" /></V2TestProvider>);
    await flush();
    const ink = container.querySelector(".ink");
    await waitFor(() => expect(fx.swapIn).toHaveBeenCalledWith(ink, "omote", 0, 180));
    expect(fx.enter).toHaveBeenCalledTimes(1);
  });
  it("still: the first text rolls in too (after the opening); later changes do not animate", async () => {
    const { rerender } = render(<V2TestProvider><Led text="09:41:08" still /></V2TestProvider>);
    await flush();
    expect(firstSet()).toMatchObject({ fx: "roll", fromBlank: true });
    set.mockClear();
    rerender(<V2TestProvider><Led text="09:41:09" still /></V2TestProvider>);
    await flush();
    expect(set.mock.calls.at(-1)?.[1]).toMatchObject({ animate: false });
  });
  it("still inside the opening: flicker", async () => {
    beginOpening();
    render(<V2TestProvider><Led text="09:41:08" still /></V2TestProvider>);
    await flush();
    expect(firstSet()).toMatchObject({ fx: "flicker", fromBlank: true });
  });
});

describe("<Led> in the page entrance window (§5)", () => {
  let now = 1000;
  beforeEach(() => { now = 1000; vi.spyOn(performance, "now").mockImplementation(() => now); });
  const loadSets = () => set.mock.calls.map((c: unknown[]) => c[1] as { animate?: boolean; fx?: string });

  it("里 mounted before the slide ends: drawn at once (no load fx)", async () => {
    pageMountedHere("plan", "now");                                     // slideEnd = 1260
    now = 1100;
    render(<V2TestProvider><Led text="作業記録" /></V2TestProvider>);
    await flush();
    expect(loadSets().length).toBeGreaterThan(0);
    expect(loadSets().every((o) => o.animate === false)).toBe(true);
    expect(retime).not.toHaveBeenCalled();
  });
  it("里 mounted after the slide (data arrived late): the short entrance, roll from blank", async () => {
    pageMountedHere("plan", "now");
    now = 1300;
    render(<V2TestProvider><Led text="作業記録" /></V2TestProvider>);
    await flush();
    expect(firstSet()).toMatchObject({ fx: "roll", fromBlank: true });
  });
  it("judged by the mount time: a font that lands after slideEnd still draws at once", async () => {
    let land!: () => void;
    vi.spyOn(fonts, "loadPixelFont").mockReturnValue(new Promise<void>((r) => { land = r; }) as never);
    pageMountedHere("plan", "now");
    now = 1100;
    render(<V2TestProvider><Led text="作業記録" /></V2TestProvider>);
    now = 2000;
    land(); await flush();
    expect(loadSets().length).toBeGreaterThan(0);
    expect(loadSets().every((o) => o.animate === false)).toBe(true);
  });
  it("表 mounted in the slide: the ink is written, neither enter nor swapIn", async () => {
    applyWorld("omote");
    pageMountedHere("plan", "now");
    now = 1100;
    const { container } = render(<V2TestProvider><Led text="作業記録" /></V2TestProvider>);
    await flush(); await new Promise((r) => requestAnimationFrame(r));
    expect(container.querySelector(".ink")!.textContent).toBe("作業記録");
    expect(fx.enter).not.toHaveBeenCalled();
    expect(fx.swapIn).not.toHaveBeenCalled();
  });
  it("表 mounted after the slide: swapIn(ink, 表, 0, rank)", async () => {
    applyWorld("omote");
    pageMountedHere("plan", "now");
    now = 1300;
    const { container } = render(<V2TestProvider><Led text="作業記録" /></V2TestProvider>);
    await flush();
    await waitFor(() => expect(fx.swapIn).toHaveBeenCalledWith(container.querySelector(".ink"), "omote", 0, 180));
  });
  it("mounted after navigate's hash write but before Shell's page effect: still drawn at once", async () => {
    pageMountedHere("tasks", "now");                                    // an earlier change, long over
    now = 5000;
    window.location.hash = "#/v2/now"; await flush();
    navigate("#/v2/plan");                                              // jsdom: no Element.animate → plain write
    expect(window.location.hash).toBe("#/v2/plan");
    render(<V2TestProvider><Led text="作業記録" /></V2TestProvider>);
    await flush();                                                      // the font lands before the page effect
    pageMountedHere("plan", "now");
    await flush();
    expect(loadSets().length).toBeGreaterThan(0);
    expect(loadSets().every((o) => o.animate === false)).toBe(true);
    window.location.hash = ""; await flush();
  });
});

describe("<Led> under an in-page swap intent (§8)", () => {
  it("里 dir +1: the board is drawn at once and the whole canvas swaps in from the right, in row order", async () => {
    swapIntent(1);
    const { container } = render(<V2TestProvider><Led text="作業記録" /></V2TestProvider>);
    await flush();
    const cv = container.querySelector("canvas");
    await waitFor(() => expect(fx.swapIn).toHaveBeenCalledWith(cv, "ura", 1, 180));
    expect(set.mock.calls.length).toBeGreaterThan(0);
    expect(set.mock.calls.every((c: unknown[]) => (c[1] as { animate?: boolean }).animate === false)).toBe(true);
    expect(retime).not.toHaveBeenCalled();
  });
  it("里 dir 0: rolls in from blank (the short entrance)", async () => {
    swapIntent(0);
    render(<V2TestProvider><Led text="作業記録" /></V2TestProvider>);
    await flush();
    expect(firstSet()).toMatchObject({ fx: "roll", fromBlank: true });
    expect(fx.swapIn).not.toHaveBeenCalled();
  });
  it("表: the ink swaps in with the intent's direction", async () => {
    applyWorld("omote");
    swapIntent(-1);
    const { container } = render(<V2TestProvider><Led text="作業記録" /></V2TestProvider>);
    await flush();
    await waitFor(() => expect(fx.swapIn).toHaveBeenCalledWith(container.querySelector(".ink"), "omote", -1, 180));
    expect(fx.enter).not.toHaveBeenCalled();
  });
  it("a tier change keeps the board's text: the next text rolls from it, not from blank, on the same canvas", async () => {
    const { container, rerender } = render(<V2TestProvider><Led ui tier={2} fit text="未做" /></V2TestProvider>);
    await flush();
    const cv = container.querySelector("canvas");
    set.mockClear();
    rerender(<V2TestProvider><Led ui tier={1} fit text="完成" /></V2TestProvider>);
    await flush();
    expect(container.querySelector("canvas")).toBe(cv);
    const anim = set.mock.calls.filter((c: unknown[]) => (c[1] as { animate?: boolean }).animate !== false);
    expect(anim).toHaveLength(1);
    expect(anim[0][1]).toMatchObject({ fx: "roll" });
    expect((anim[0][1] as { fromBlank?: boolean }).fromBlank).not.toBe(true);
  });
  it("a tier change with the same text: no animation, re-laid once", async () => {
    const { rerender } = render(<V2TestProvider><Led ui tier={2} fit text="未做" /></V2TestProvider>);
    await flush();
    set.mockClear();
    rerender(<V2TestProvider><Led ui tier={1} fit text="未做" /></V2TestProvider>);
    await flush();
    expect(set.mock.calls.length).toBeGreaterThan(0);
    expect(set.mock.calls.every((c: unknown[]) => (c[1] as { animate?: boolean }).animate === false)).toBe(true);
  });
});
