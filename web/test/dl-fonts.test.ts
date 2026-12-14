import { afterEach, describe, expect, it, vi } from "vitest";

// DL2 (motion r2a 设计 §7.2): a cut that fails to load is not asked for again by pixelFontsLoading — otherwise every
// 里 redraw re-requests it, waits, fails, and the canvas never draws. pixelFontsInFlight answers whether any cut is on
// its way (useCanvas snapshots only then, §7.3 第 2 条). Each test imports a fresh module (its cut sets are module state).

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.resetModules(); delete (document as { fonts?: unknown }).fonts; });

/** FontFace whose load() for each family waits on a gate the test opens (`ok`) or fails (`fail`). */
function stubFonts() {
  const gates = new Map<string, { ok: () => void; fail: () => void }>();
  const made: string[] = [];
  vi.stubGlobal("FontFace", class {
    constructor(public family: string) { made.push(family); }
    load() { return new Promise((res, rej) => { gates.set(this.family, { ok: () => res(this), fail: () => rej(new Error("404")) }); }); }
  });
  Object.defineProperty(document, "fonts", { configurable: true, value: { add: () => {} } });
  vi.spyOn(console, "error").mockImplementation(() => {});
  return { gates, made };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("pixel font waits (DL2)", () => {
  it("a failing cut: settles once, then reports nothing to wait for and is not asked for again", async () => {
    const { gates, made } = stubFonts();
    const { pixelFontsLoading } = await import("../src/led/fonts");
    const p = pixelFontsLoading(["fp8-sc"]);
    expect(p).not.toBeNull();
    gates.get("fp8-sc")!.fail();
    await p;
    expect(pixelFontsLoading(["fp8-sc"])).toBeNull();
    expect(made).toEqual(["fp8-sc"]);
  });

  it("pixelFontsInFlight: false before any request, true while loading, false once loaded", async () => {
    const { gates } = stubFonts();
    const { pixelFontsInFlight, pixelFontsLoading, pixelFontLoading } = await import("../src/led/fonts");
    expect(pixelFontsInFlight()).toBe(false);
    const p = pixelFontsLoading(["fp12-jp"]);
    expect(pixelFontsInFlight()).toBe(true);
    expect(pixelFontLoading(12, "ja")).toBe(true);
    gates.get("fp12-jp")!.ok();
    await p; await settle();
    expect(pixelFontsInFlight()).toBe(false);
    expect(pixelFontLoading(12, "ja")).toBe(false);
    expect(pixelFontsLoading(["fp12-jp"])).toBeNull();
  });

  it("pixelFontsInFlight: false after a failure, also while loadPixelFont asks for the failed cut again", async () => {
    const { gates } = stubFonts();
    const { loadPixelFont, pixelFontsInFlight, pixelFontLoading } = await import("../src/led/fonts");
    const p = loadPixelFont(10, "zh");
    expect(pixelFontsInFlight()).toBe(true);
    gates.get("fp10-sc")!.fail();
    await p; await settle();
    expect(pixelFontsInFlight()).toBe(false);
    void loadPixelFont(10, "zh");                                        // a component's font effect retries it
    expect(pixelFontsInFlight()).toBe(false);
    expect(pixelFontLoading(10, "zh")).toBe(false);
  });

  it("collectCuts records the cuts bits() is asked for inside it, nothing outside", async () => {
    const { collectCuts, noteCut } = await import("../src/led/fonts");
    noteCut(8, "zh");
    const cuts = collectCuts(() => { noteCut(12, "ja"); noteCut(8, "zh"); noteCut(12, "ja"); });
    expect([...cuts].sort()).toEqual(["fp12-jp", "fp8-sc"]);
  });

  it("bits() notes its cut inside collectCuts, on a fresh draw and on a cache hit (the wiring DL2 depends on)", async () => {
    const { collectCuts } = await import("../src/led/fonts");
    const { __clearBitsCache, bits } = await import("../src/led/bits");
    __clearBitsCache();
    // a minimal 2D context: bits() samples it and (no FontFace API here: the cut counts as ready) caches the result
    const canvas = { width: 0, height: 0 };
    const ctx = { canvas, font: "", textBaseline: "alphabetic", fillStyle: "#fff", measureText: (t: string) => ({ width: t.length * 48 }),
      clearRect() {}, fillText() {}, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as never);
    let first: unknown;
    expect([...collectCuts(() => { first = bits("あ", 12, "ja"); })]).toEqual(["fp12-jp"]);
    let again: unknown;
    expect([...collectCuts(() => { again = bits("あ", 12, "ja"); })]).toEqual(["fp12-jp"]);
    expect(again).toBe(first);                                           // the second one was a cache hit
    expect([...collectCuts(() => { bits("字", 8, "zh"); })]).toEqual(["fp8-sc"]);
    __clearBitsCache();
  });
});

