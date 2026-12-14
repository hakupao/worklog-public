import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rec, type Call } from "./canvas-rec";

// DL2 (motion r2a 设计 §7.2–7.3) in useCanvas, with the font and fade modules stood in: a redraw that waits on a pixel
// cut keeps its pending language fade across a re-run of the effect, waits only for the cuts it draws in, and copies
// the canvas (a snapshot) only when it may really have to wait — never once every cut is in (R2-L3, Review Focus 4).

const font = vi.hoisted(() => ({ busy: false, flight: false, gate: null as Promise<void> | null, asked: [] as string[][] }));
vi.mock("../src/led/fonts", async (orig) => {
  const m = await orig<typeof import("../src/led/fonts")>();
  return {
    ...m,
    pixelFontsLoading: (fams: Iterable<string>) => { const f = [...fams]; font.asked.push(f); return f.includes("fp8-sc") && font.busy ? font.gate : null; },
    pixelFontsInFlight: () => font.flight,
  };
});
const fade = vi.hoisted(() => ({ next: null as (() => void) | null }));
vi.mock("../src/motion/langFade", () => ({ langFadeAt: () => { const f = fade.next; fade.next = null; return f; } }));

import { useCanvas } from "../src/chart/useCanvas";
import { noteCut } from "../src/led/fonts";
import { osReduced, setReducedSource } from "../src/motion/tokens";

function Cv({ n, draw }: { n: number; draw: () => void }) {
  const ref = useCanvas(() => draw(), [n]);
  return <canvas ref={ref} />;
}

let calls: Call[] = [];
let created: HTMLCanvasElement[] = [];
/** Canvases created and never put in the document: snapshots (React's own <canvas> is in the document). */
const made = () => created.filter((c) => !c.isConnected).length;
let open: () => void = () => {};
/** The next wait: fp8-sc is not in; `open()` lets it in. */
const hold = () => { font.busy = true; font.gate = new Promise<void>((r) => { open = () => { font.busy = false; r(); }; }); };
const arrive = async () => { open(); await font.gate; await Promise.resolve(); await Promise.resolve(); };
const clears = () => calls.filter((c) => c.op === "clearRect").length;

beforeEach(() => {
  font.busy = false; font.flight = false; font.gate = null; font.asked = [];
  fade.next = null;
  const r = rec();
  calls = r.calls;
  vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ width: 300, height: 100, left: 0, top: 0, right: 300, bottom: 100, x: 0, y: 0 }) as DOMRect);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => r.ctx as never);
  created = [];
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((tag: string, o?: ElementCreationOptions) => {
    const el = create(tag, o);
    if (tag === "canvas") created.push(el as HTMLCanvasElement);
    return el;
  }) as typeof document.createElement);
});
afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllGlobals();
  setReducedSource(osReduced);
  delete document.documentElement.dataset.world;
});

describe("useCanvas DL2 (设计 §7.3)", () => {
  it("a fade left waiting by a cleaned-up run is finished by the next run, once the cut is in", async () => {
    const draw = vi.fn(() => noteCut(8, "zh"));
    const v = render(<Cv n={1} draw={draw} />);                       // first draw: nothing loading
    hold();
    const done = vi.fn();
    fade.next = done;
    v.rerender(<Cv n={2} draw={draw} />);                              // the switch's redraw: held for fp8-sc
    v.rerender(<Cv n={3} draw={draw} />);                              // re-run before the font: langFadeAt has nothing new
    expect(done).not.toHaveBeenCalled();
    await arrive();
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("waits only for the cuts the draw used", () => {
    hold();
    const draw = vi.fn(() => noteCut(10, "ja"));
    render(<Cv n={1} draw={draw} />);
    expect(font.asked).toEqual([["fp10-jp"]]);                         // fp8-sc (loading) is not this canvas's cut
    expect(draw).toHaveBeenCalledTimes(1);
    expect(clears()).toBe(0);                                          // not held: drawn as is
  });

  it("R2-L3: every cut in — 10 redraws create no canvas", () => {
    const draw = vi.fn(() => noteCut(8, "zh"));
    const v = render(<Cv n={0} draw={draw} />);
    created = [];
    for (let n = 1; n <= 10; n++) v.rerender(<Cv n={n} draw={draw} />);
    expect(draw).toHaveBeenCalledTimes(11);
    expect(made()).toBe(0);
  });

  it("a redraw handed a language fade that must wait: no snapshot, nothing cleared; one draw when the cut is in, then the fade", async () => {
    const draw = vi.fn(() => noteCut(8, "zh"));
    const v = render(<Cv n={1} draw={draw} />);
    font.flight = true;                                                // another cut is on its way too: only the fade stops the copy
    hold();
    const done = vi.fn();
    fade.next = done;
    created = []; calls.length = 0; draw.mockClear();
    v.rerender(<Cv n={2} draw={draw} />);
    expect(made()).toBe(0);
    expect(clears()).toBe(0);                                          // the fallback frame stays under the fade's ghost
    expect(draw).toHaveBeenCalledTimes(1);                             // the collecting draw
    expect(done).not.toHaveBeenCalled();
    font.flight = false;
    await arrive();
    expect(draw).toHaveBeenCalledTimes(2);
    expect(done).toHaveBeenCalledTimes(1);
    expect(made()).toBe(0);
  });

  it("no fade, nothing in flight, the draw finds it must wait: no snapshot, the fallback frame kept, drawn again when the cut is in", async () => {
    const draw = vi.fn(() => noteCut(8, "zh"));
    const v = render(<Cv n={1} draw={draw} />);
    hold();
    created = []; calls.length = 0; draw.mockClear();
    v.rerender(<Cv n={2} draw={draw} />);
    expect(made()).toBe(0);
    expect(clears()).toBe(0);
    expect(draw).toHaveBeenCalledTimes(1);
    await arrive();
    expect(draw).toHaveBeenCalledTimes(2);
  });

  it("no fade, a cut already in flight, the draw must wait: the old picture is snapshot and put back, drawn once more when in", async () => {
    const draw = vi.fn(() => noteCut(8, "zh"));
    const v = render(<Cv n={1} draw={draw} />);
    font.flight = true;
    hold();
    created = []; calls.length = 0; draw.mockClear();
    v.rerender(<Cv n={2} draw={draw} />);
    expect(made()).toBe(1);
    expect(clears()).toBe(1);
    expect(calls.filter((c) => c.op === "drawImage").length).toBeGreaterThanOrEqual(1);
    font.flight = false;
    await arrive();
    expect(draw).toHaveBeenCalledTimes(2);
  });

  it("the first draw must wait: the canvas is cleared, no snapshot, drawn once the cut is in", async () => {
    font.flight = true;
    hold();
    const draw = vi.fn(() => noteCut(8, "zh"));
    render(<Cv n={1} draw={draw} />);
    expect(draw).toHaveBeenCalledTimes(1);                             // the collecting draw
    expect(clears()).toBe(1);
    expect(made()).toBe(0);
    font.flight = false;
    await arrive();
    expect(draw).toHaveBeenCalledTimes(2);
    expect(clears()).toBe(1);
  });

  it("reduced(): never waits, never snapshots, the first draw not cleared; a later redraw draws again", () => {
    setReducedSource(() => true);
    font.flight = true;
    hold();
    const draw = vi.fn(() => noteCut(8, "zh"));
    const v = render(<Cv n={1} draw={draw} />);
    expect(font.asked).toEqual([]);
    expect(clears()).toBe(0);
    v.rerender(<Cv n={2} draw={draw} />);                              // the font's arrival re-runs the effect
    expect(draw).toHaveBeenCalledTimes(2);
    expect(made()).toBe(0);
    expect(clears()).toBe(0);
  });

  it("表 (data-world=omote): never waits", () => {
    document.documentElement.dataset.world = "omote";
    font.flight = true;
    hold();
    const draw = vi.fn(() => noteCut(8, "zh"));
    const v = render(<Cv n={1} draw={draw} />);
    v.rerender(<Cv n={2} draw={draw} />);
    expect(font.asked).toEqual([]);
    expect(made()).toBe(0);
    expect(clears()).toBe(0);
  });
});

describe("useCanvas DL2: interrupted waits", () => {
  it("a world switch 里 → 表 mid-wait: the next draw is final and finishes the fade; the cut's arrival draws nothing more", async () => {
    const draw = vi.fn(() => noteCut(8, "zh"));
    const v = render(<Cv n={1} draw={draw} />);
    hold();
    const done = vi.fn();
    fade.next = done;
    v.rerender(<Cv n={2} draw={draw} />);
    document.documentElement.dataset.world = "omote";
    draw.mockClear();
    v.rerender(<Cv n={3} draw={draw} />);                              // the world switch redraws (world is a dep of every caller)
    expect(draw).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledTimes(1);
    await arrive();
    expect(draw).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("unmounted mid-wait: the cut's arrival draws nothing and throws nothing", async () => {
    const draw = vi.fn(() => noteCut(8, "zh"));
    const v = render(<Cv n={1} draw={draw} />);
    hold();
    v.rerender(<Cv n={2} draw={draw} />);
    v.unmount();
    draw.mockClear();
    await arrive();
    expect(draw).not.toHaveBeenCalled();
  });

  it("ResizeObserver (reports once on observe): a new size while held does not redraw; the held draw runs at the new size", async () => {
    let w = 300;
    vi.mocked(HTMLCanvasElement.prototype.getBoundingClientRect).mockImplementation(() => ({ width: w, height: 100, left: 0, top: 0, right: w, bottom: 100, x: 0, y: 0 }) as DOMRect);
    const obs: (() => void)[] = [];
    vi.stubGlobal("ResizeObserver", class { constructor(private cb: () => void) {} observe() { obs.push(this.cb); this.cb(); } disconnect() {} });
    const sizes: number[] = [];
    const draw = vi.fn(() => { noteCut(8, "zh"); });
    function Sized({ n }: { n: number }) {
      const ref = useCanvas((_x, cw) => { sizes.push(cw); draw(); }, [n]);
      return <canvas ref={ref} />;
    }
    const v = render(<Sized n={1} />);
    expect(draw).toHaveBeenCalledTimes(1);                             // the observe() report is the size just drawn
    hold();
    v.rerender(<Sized n={2} />);
    expect(draw).toHaveBeenCalledTimes(2);
    w = 420;
    obs.at(-1)!();
    expect(draw).toHaveBeenCalledTimes(2);                             // held: no redraw
    await arrive();
    expect(draw).toHaveBeenCalledTimes(3);
    expect(sizes.at(-1)).toBe(420);
    w = 500;                                                           // after the wait: a new size redraws again
    obs.at(-1)!();
    expect(draw).toHaveBeenCalledTimes(4);
    expect(sizes.at(-1)).toBe(500);
  });
});
