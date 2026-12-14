// motion r2b 设计 §4.3 (里 glow on new data) and §4.6 (phosphor: the amber a put-out dot fades through), on the board.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Board } from "../../src/led/board";
import { brighten, glowLevel } from "../../src/led/glow";
import { isLive } from "../../src/led/loop";
import { DUR, d, osReduced, setReducedSource, setSpeedSource } from "../../src/motion/tokens";
import { rec } from "../canvas-rec";

// every string lights a solid block 2 columns per character (jsdom has no canvas to draw the pixel font)
vi.mock("../../src/led/bits", () => ({
  bits: (text: string, size: number) => ({ w: Array.from(text).length * 2, h: size, on: new Uint8Array(Array.from(text).length * 2 * size).fill(1) }),
  __clearBitsCache: () => {},
}));

const box = (w = 200) => ({ left: 0, top: 0, width: w, height: 30, right: w, bottom: 30, x: 0, y: 0, toJSON() { return this; } }) as DOMRect;
let rect = box();
beforeEach(() => {
  rect = box();
  vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockImplementation(() => rect);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => rec().ctx as never);
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
  document.documentElement.dataset.world = "ura";
});
afterEach(() => {
  vi.useRealTimers();
  delete document.documentElement.dataset.world;
  setReducedSource(osReduced); setSpeedSource(() => 1);
  localStorage.removeItem("wl-degrade");
});

type Fx = { glowCells: Set<number> | null; phos: { x: number; y: number }[] | null };
const fx = (b: Board) => b as unknown as Fx;
const run = (ms: number) => vi.advanceTimersByTime(ms);
/** "ab" → "abcd" lights new dots (glow when fresh); "abcd" → "ab" puts dots out (phosphor when animated). */
function twoSets(o: { fresh?: boolean; animate?: boolean; shrink?: boolean } = {}): Board {
  const b = new Board(document.createElement("canvas"), { size: 10 });
  b.set(o.shrink ? "abcd" : "ab", { animate: false });
  b.set(o.shrink ? "ab" : "abcd", { fresh: o.fresh ?? true, animate: o.animate });
  return b;
}
const glowLevelNow = (b: Board) => { const g = b as unknown as { glowT0: number; glowMs: number }; return glowLevel(performance.now() - g.glowT0, g.glowMs); };
const cols = (b: Board) => new Set([...fx(b).glowCells!].map((c) => c % b.nx));

describe("glow (设计 §4.3)", () => {
  it("a fresh data set: only dots newly lit or recoloured glow", () => {
    const b = twoSets({ animate: false });
    expect([...cols(b)].sort((x, y) => x - y)).toEqual([4, 5, 6, 7]);        // c, d; not a, b
    expect(fx(b).glowCells!.size).toBe(4 * 10);
    const r = new Board(document.createElement("canvas"), { size: 10 });
    r.set("ab", { animate: false, color: "#ffad3a" });
    r.set("ab", { animate: false, color: "#30d158", fresh: true });              // same dots, new colour
    expect([...cols(r)].sort((x, y) => x - y)).toEqual([0, 1, 2, 3]);
  });
  it("the glowing dots are drawn brightened, the others in their own colour", () => {
    const dot = vi.spyOn(Board.prototype, "dot");
    const b = twoSets({ animate: false });
    const calls = dot.mock.calls.filter((c) => c[0] < 8);
    expect(calls.filter((c) => c[0] >= 4).every((c) => c[2] === brighten("#ffad3a", 1))).toBe(true);
    expect(calls.filter((c) => c[0] < 4).every((c) => c[2] === "#ffad3a")).toBe(true);
    dot.mockClear();
    run(d(DUR.glow) / 2);
    b.draw();
    const mid = dot.mock.calls.filter((c) => c[0] === 5).at(-1)![2];      // the draw just now, at the middle
    expect(mid).toBe(brighten("#ffad3a", 0.5));
  });
  it("the glow ends after d(DUR.glow) and the loop stops", () => {
    const b = twoSets({ animate: false });
    expect(isLive(b)).toBe(true);
    run(DUR.glow - 50);
    expect(fx(b).glowCells).not.toBeNull();
    run(100);
    expect(fx(b).glowCells).toBeNull();
    expect(isLive(b)).toBe(false);
  });
  it("at speed 0.5 the glow is still on at 1× its length", () => {
    setSpeedSource(() => 0.5);
    const b = twoSets({ animate: false });
    run(DUR.glow + 100);
    expect(fx(b).glowCells).not.toBeNull();
    expect(isLive(b)).toBe(true);
    run(DUR.glow);
    expect(fx(b).glowCells).toBeNull();
  });
  it("a set that is not fresh: no glow", () => {
    expect(fx(twoSets({ fresh: false, animate: false })).glowCells).toBeNull();
  });
  it("no previous frame (first set): neither", () => {
    const b = new Board(document.createElement("canvas"), { size: 10 });
    b.set("abcd", { fresh: true });
    expect(fx(b).glowCells).toBeNull();
    expect(fx(b).phos).toBeNull();
  });
});

describe("phosphor (设计 §4.6)", () => {
  it("里 animated roll that puts dots out leaves phosphor; it ends after d(DUR.phosphor)", () => {
    const dot = vi.spyOn(Board.prototype, "dot");
    const b = twoSets({ shrink: true, fresh: false });
    expect(new Set(fx(b).phos!.map((p) => p.x))).toEqual(new Set([4, 5, 6, 7]));   // c, d went out
    expect(dot.mock.calls.some((c) => c[2] === "#ffad3a" && c[3] === 0.75 && c[0] >= 4)).toBe(true);
    run(DUR.phosphor - 20);
    expect(fx(b).phos).not.toBeNull();
    run(40);
    expect(fx(b).phos).toBeNull();
    run(1000);
    expect(isLive(b)).toBe(false);
  });
  it("表 (data-world=omote): no phosphor", () => {
    document.documentElement.dataset.world = "omote";
    expect(fx(twoSets({ shrink: true })).phos).toBeNull();
  });
  it("animate:false: no phosphor", () => {
    expect(fx(twoSets({ shrink: true, animate: false })).phos).toBeNull();
  });
});

describe("the three gates", () => {
  it("reduced(): no glow, no phosphor", () => {
    setReducedSource(() => true);
    expect(fx(twoSets({ animate: false })).glowCells).toBeNull();
    expect(fx(twoSets({ shrink: true })).phos).toBeNull();
  });
  it("reduced() turned on mid-glow: the next frame ends it", () => {
    const b = twoSets({ animate: false }), p = twoSets({ shrink: true });
    run(100);
    expect(fx(b).glowCells).not.toBeNull();
    expect(fx(p).phos).not.toBeNull();
    setReducedSource(() => true);
    run(20);
    expect(fx(b).glowCells).toBeNull();
    expect(fx(p).phos).toBeNull();
    expect(isLive(b)).toBe(false);
  });
  it("degrade 3: no glow", () => {
    localStorage.setItem("wl-degrade", "3");
    expect(fx(twoSets({ animate: false })).glowCells).toBeNull();
  });
  it("degrade 2: no phosphor, glow still (设计 §3.3; O1 review LOW-2)", () => {
    localStorage.setItem("wl-degrade", "2");
    expect(fx(twoSets({ shrink: true })).phos).toBeNull();
    expect(fx(twoSets({ animate: false })).glowCells).not.toBeNull();
  });
  it("degrade 1: no phosphor, glow still", () => {
    localStorage.setItem("wl-degrade", "1");
    expect(fx(twoSets({ shrink: true })).phos).toBeNull();
    expect(fx(twoSets({ animate: false })).glowCells).not.toBeNull();
  });
});

describe("one diff per set", () => {
  it("drawFx reuses the diff's dots (dotsOf called twice per set, not four times)", () => {
    const b = new Board(document.createElement("canvas"), { size: 10 });
    b.set("abcd", { animate: false, color: "#30d158" });
    const spy = vi.spyOn(b, "dotsOf"), dot = vi.spyOn(b, "dot");
    b.set("ab", { fx: "morph", fresh: true, color: "#5ac8fa" });              // glow (recoloured) + phosphor + fx frames
    for (let i = 0; i < 5; i++) run(16);
    expect(fx(b).glowCells).not.toBeNull();
    expect(fx(b).phos).not.toBeNull();
    expect(spy).toHaveBeenCalledTimes(2);
    // the fx frames draw the phosphor too (amber is neither text's colour here)
    expect(dot.mock.calls.some((c) => c[2] === "#ffad3a" && c[0] >= 4)).toBe(true);
  });
});

describe("what place() brightens (O1 review LOW-3)", () => {
  it("mid-roll, only the incoming text glows: the outgoing one is drawn in its own colour", () => {
    const dot = vi.spyOn(Board.prototype, "dot");
    const b = new Board(document.createElement("canvas"), { size: 10 });
    b.set("ab", { animate: false, color: "#30d158" });
    b.set("ab", { fx: "roll", fresh: true, color: "#5ac8fa" });               // every dot recoloured: all of them glow
    dot.mockClear();
    run(100);                                                                  // mid-roll: both bitmaps on screen
    expect(b.t).toBeGreaterThan(0); expect(b.t).toBeLessThan(1);
    const colours = new Set(dot.mock.calls.map((c) => c[2]));
    expect(colours.has("#30d158")).toBe(true);                                 // the outgoing text, plain
    expect([...colours].some((c) => c !== "#30d158" && c !== "#5ac8fa" && c !== brighten("#5ac8fa", glowLevelNow(b)))).toBe(false);
  });
  it("a scrolled marquee: a dot past the lattice at rest never takes a lit cell of the next row", () => {
    rect = box(20);                                                            // 10 columns; "abcdefgh" is 16 wide
    const dot = vi.spyOn(Board.prototype, "dot");
    const b = new Board(document.createElement("canvas"), { size: 10, align: "left" });
    b.set("abcdefgh", { animate: false, color: "#30d158" });
    b.set("abcdefgh", { animate: false, fresh: true, color: "#5ac8fa" });     // every visible cell lit (columns 0–9)
    b.hover(true);
    run(600 + 55 * 4 + 10);                                                    // hold, then a 4-dot crawl
    dot.mockClear();
    b.draw();
    const lit = brighten("#5ac8fa", glowLevelNow(b));
    expect(dot.mock.calls.some((c) => c[2] === lit)).toBe(true);               // the glow is still on
    // the last `sc` columns now show text columns nx … nx+sc−1: never lit at rest, so never brightened
    const sc = Math.floor((b as unknown as { scroll: number }).scroll);
    expect(sc).toBeGreaterThanOrEqual(2);
    const tail = dot.mock.calls.filter((c) => c[0] >= b.nx - sc);
    expect(tail.length).toBeGreaterThan(0);
    expect(tail.every((c) => c[2] === "#5ac8fa")).toBe(true);
  });
});

describe("interrupted", () => {
  it("a plain set mid-glow ends the glow (a new picture, no new data)", () => {
    const b = new Board(document.createElement("canvas"), { size: 10 });
    b.set("ab", { animate: false });
    b.set("abcd", { animate: false, fresh: true });
    run(300);
    b.set("abcde", { animate: false });
    expect(fx(b).glowCells).toBeNull();
  });
  it("a second fresh set mid-glow: only what it lit glows, from its own start", () => {
    const b = new Board(document.createElement("canvas"), { size: 10 });
    b.set("ab", { animate: false });
    b.set("abcd", { animate: false, fresh: true });
    run(1500);
    b.set("abcde", { animate: false, fresh: true });
    expect([...cols(b)].sort((x, y) => x - y)).toEqual([8, 9]);
    run(DUR.glow - 100);
    expect(fx(b).glowCells).not.toBeNull();                                    // timed from the second set
  });
  it("dispose() mid-glow leaves the loop", () => {
    const b = twoSets({ animate: false });
    run(100);
    b.dispose();
    expect(isLive(b)).toBe(false);
    run(100);
    expect(isLive(b)).toBe(false);
  });
  it("a resize that changes the lattice mid-glow ends it; one that keeps it does not", () => {
    const b = twoSets({ animate: false });
    run(100);
    b.resize();                                                                // same box: same cells
    expect(fx(b).glowCells).not.toBeNull();
    rect = box(160);
    b.resize();                                                                // nx 100 → 80: the cells moved
    expect(fx(b).glowCells).toBeNull();
  });
});
