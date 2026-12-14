// motion r2b 设计 §6.2–§6.4: a clipped board's always-on crawl (auto), staggered from its first text, at 15 fps.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Board, CRAWL, CRAWL_FRAME_MS } from "../../src/led/board";
import { brighten } from "../../src/led/glow";
import { isLive } from "../../src/led/loop";
import { DUR, d, osReduced, setReducedSource, setSpeedSource } from "../../src/motion/tokens";
import { rec } from "../canvas-rec";

// every string lights a solid block 2 columns per character (jsdom has no canvas to draw the pixel font)
vi.mock("../../src/led/bits", () => ({
  bits: (text: string, size: number) => ({ w: Array.from(text).length * 2, h: size, on: new Uint8Array(Array.from(text).length * 2 * size).fill(1) }),
  __clearBitsCache: () => {},
}));

const box = (w: number) => ({ left: 0, top: 0, width: w, height: 30, right: w, bottom: 30, x: 0, y: 0, toJSON() { return this; } }) as DOMRect;
let rect = box(40);                                  // 20 dots across (PITCH 2)
beforeEach(() => {
  rect = box(40);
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

const LONG = "abcdefghijklmnop";                         // 32 columns: overflows 20 dots by 12
const run = (ms: number) => vi.advanceTimersByTime(ms);
const scroll = (b: Board) => (b as unknown as { scroll: number }).scroll;
const glowCells = (b: Board) => (b as unknown as { glowCells: Set<number> | null }).glowCells;
const board = (o: { marquee?: boolean } = {}) => new Board(document.createElement("canvas"), { size: 10, marquee: o.marquee ?? false });
/** A clip board showing LONG at rest, crawling with `hold`. */
function crawling(hold = 600): Board {
  const b = board();
  b.set(LONG, { animate: false });
  b.crawl(hold);
  return b;
}
/** draws of `b` within the next `ms` */
function drawsIn(b: Board, ms: number): number {
  const draw = vi.spyOn(b, "draw");
  run(ms);
  const n = draw.mock.calls.length;
  draw.mockRestore();
  return n;
}

describe("always-on crawl (设计 §6.2, §6.3)", () => {
  it("auto crawls without a hover", () => {
    const b = crawling(600);
    expect(isLive(b)).toBe(true);
    run(500);
    expect(scroll(b)).toBe(0);                                   // its own start hold
    run(100 + 5 * CRAWL.dotMs);
    expect(scroll(b)).toBeGreaterThan(2);
    expect(scroll(b)).toBeLessThan(8);
  });

  it("crawlOff() goes back to the still line", () => {
    const b = crawling(600);
    run(600 + 10 * CRAWL.dotMs);
    expect(scroll(b)).toBeGreaterThan(0);
    const draw = vi.spyOn(b, "draw");
    b.crawlOff();
    expect(scroll(b)).toBe(0);
    expect(draw).toHaveBeenCalled();
    run(100);
    expect(isLive(b)).toBe(false);
    expect(scroll(b)).toBe(0);
  });

  it("a hover does not interrupt auto", () => {
    const b = crawling(600);
    run(600 + 10 * CRAWL.dotMs);
    const s = scroll(b);
    b.hover(true);
    expect(scroll(b)).toBe(s);
    run(5 * CRAWL.dotMs);
    expect(scroll(b)).toBeGreaterThan(s);
    const s2 = scroll(b);
    b.hover(false);
    expect(scroll(b)).toBe(s2);
    expect(isLive(b)).toBe(true);
    run(3 * CRAWL.dotMs);
    expect(scroll(b)).toBeGreaterThan(s2);
  });

  it("crawl → first set → the first crawl starts after about autoHold, not 5000ms", () => {
    const b = board();
    b.crawl(1200);                                               // registered before it has any text (<Led>'s layout effect)
    b.set(LONG, { fx: "roll", fromBlank: true });                // the first text rolls in
    run(460 + 1100);
    expect(scroll(b)).toBe(0);
    run(400);
    expect(scroll(b)).toBeGreaterThan(0);
  });

  it("auto: after a new text the crawl restarts after autoHold", () => {
    const b = crawling(1800);
    run(1800 + 10 * CRAWL.dotMs);
    expect(scroll(b)).toBeGreaterThan(0);
    b.set(`${LONG}q`, { animate: false });
    expect(scroll(b)).toBe(0);
    run(1700);
    expect(scroll(b)).toBe(0);
    run(300);
    expect(scroll(b)).toBeGreaterThan(0);
  });

  it("an auto board with nx = 0 does not enter the loop", () => {
    rect = box(0);                                               // display:none, or not laid out yet
    const b = crawling(600);
    expect(b.nx).toBe(0);
    expect(b.overflows()).toBe(false);
    expect(isLive(b)).toBe(false);
    b.set(`${LONG}q`, { animate: false });
    expect(isLive(b)).toBe(false);
  });

  it("an auto board whose box narrows starts crawling (a relayout's resize kicks it)", () => {
    rect = box(200);
    const b = crawling(600);
    expect(isLive(b)).toBe(false);                               // it fits
    rect = box(40);
    b.resize();
    b.set(LONG, { animate: false });                             // the relayout's set: same text, returns early
    expect(isLive(b)).toBe(true);
    run(600 + 10 * CRAWL.dotMs);
    expect(scroll(b)).toBeGreaterThan(0);
  });

  it("an auto board whose box widens until the text fits goes back to the start (scroll 0, picture unshifted)", () => {
    const b = crawling(600);
    run(600 + 8 * CRAWL.dotMs + 100);
    expect(scroll(b)).toBeGreaterThan(4);                        // mid-crawl
    const dot = vi.spyOn(Board.prototype, "dot"), draw = b.draw.bind(b);
    let at = 0;                                                  // where the latest picture's dots start
    b.draw = () => { at = dot.mock.calls.length; draw(); };
    rect = box(200);                                             // the box widened: 100 dots, the text fits
    b.resize();
    b.set(LONG, { animate: false });                             // the relayout's set: same text, returns early
    expect(scroll(b)).toBe(0);
    expect(Math.min(...dot.mock.calls.slice(at).map((c) => c[0]))).toBe(0);   // its first column is drawn again
    run(500);
    expect(isLive(b)).toBe(false);
    expect(scroll(b)).toBe(0);
    rect = box(40);                                              // narrower again: it holds its own wait, then crawls
    b.resize();
    expect(isLive(b)).toBe(true);
    run(500);
    expect(scroll(b)).toBe(0);
    run(100 + 10 * CRAWL.dotMs);
    expect(scroll(b)).toBeGreaterThan(0);
  });

  it("the whole cycle: crawl to the end, hold CRAWL.endHold, jump back, hold CRAWL.restartHold", () => {
    const b = crawling(600);
    const span = 32 - 20 + 2;
    run(600 + span * CRAWL.dotMs + 100);
    expect(scroll(b)).toBe(span);
    run(CRAWL.endHold - 200);
    expect(scroll(b)).toBe(span);
    run(300);
    expect(scroll(b)).toBe(0);
    run(CRAWL.restartHold - 200);
    expect(scroll(b)).toBe(0);
    run(400);
    expect(scroll(b)).toBeGreaterThan(0);
  });

  it("reduced() turned on mid-crawl with no resync: the next frame stops it (里, O3 review LOW-2)", () => {
    const b = crawling(600);
    run(600 + 8 * CRAWL.dotMs);
    const s = scroll(b);
    expect(s).toBeGreaterThan(0);
    setReducedSource(() => true);                                // (no crawlOff: the board asks reduced() itself)
    run(50);
    expect(isLive(b)).toBe(false);
    run(1000);
    expect(scroll(b)).toBeLessThanOrEqual(s + 1);                // it went no further
  });

  it("dispose() leaves no frame", () => {
    const b = crawling(600);
    run(700);
    b.dispose();
    expect(isLive(b)).toBe(false);
    run(50);                                                     // the shared loop's last frame finds nothing live
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("15 fps (设计 §6.4)", () => {
  it("frames closer than CRAWL_FRAME_MS skip the draw but keep the loop", () => {
    const b = board();
    b.set(LONG.repeat(6), { animate: false });                   // long enough to crawl the whole second
    b.crawl(600);
    run(700);
    const frame = vi.spyOn(b, "frame");
    const n = drawsIn(b, 1000);
    expect(frame.mock.calls.length).toBeGreaterThan(50);         // the loop runs every frame
    expect(n).toBeLessThanOrEqual(Math.ceil(1000 / CRAWL_FRAME_MS) + 1);
    expect(n).toBeGreaterThanOrEqual(12);
    expect(isLive(b)).toBe(true);
  });

  it("no draw while holding (scroll unchanged)", () => {
    const b = crawling(1200);
    expect(drawsIn(b, 1100)).toBe(0);                            // crawl() drew the still line once
    expect(drawsIn(b, 600)).toBeGreaterThan(3);                  // then it moves
    const span = 32 - 20 + 2;
    run(span * CRAWL.dotMs - 400);                               // the end reached (500ms in already), 100ms into its hold
    expect(scroll(b)).toBe(span);
    expect(drawsIn(b, CRAWL.endHold - 300)).toBe(0);             // the end hold
    expect(drawsIn(b, 400)).toBe(1);                             // the jump back: one picture, then the restart hold             // the end hold
  });

  it("frames during a transition (t < 1) are not capped", () => {
    const b = crawling(600);
    run(700);
    const draw = vi.spyOn(b, "draw");
    b.set("ponmlkjihgfedcba", { fx: "roll" });                   // a 460ms roll
    run(300);
    expect(draw.mock.calls.length).toBeGreaterThan(Math.ceil(300 / CRAWL_FRAME_MS) + 4);
  });

  it("frames during a glow are not capped", () => {
    const b = crawling(600);
    run(700);
    const draw = vi.spyOn(b, "draw");
    b.set(LONG, { animate: false, fresh: true, color: "#30d158" });   // new data: its dots glow (and the hold restarts)
    expect(glowCells(b)).not.toBeNull();
    run(500);
    expect(draw.mock.calls.length).toBeGreaterThan(Math.ceil(500 / CRAWL_FRAME_MS) + 10);
  });

  it("a glow that ends mid-hold leaves no brightened dot on screen", () => {
    const b = crawling(d(DUR.glow) + 2000);                      // the hold outlasts the glow
    const dot = vi.spyOn(Board.prototype, "dot"), draw = b.draw.bind(b);
    let at = 0;                                                  // where the latest picture's dots start
    b.draw = () => { at = dot.mock.calls.length; draw(); };
    b.set(LONG, { animate: false, fresh: true, color: "#30d158" });
    expect(dot.mock.calls.slice(at).some((c) => c[2] === brighten("#30d158", 1))).toBe(true);
    run(d(DUR.glow) + 200);
    expect(glowCells(b)).toBeNull();
    // the last picture drawn: after the glow's end, every dot in its own colour
    const lastDraw = dot.mock.calls.slice(at);
    expect(lastDraw.length).toBe(20 * 10);
    expect(lastDraw.every((c) => c[2] === "#30d158")).toBe(true);
    expect(scroll(b)).toBe(0);                                   // still holding
  });

  it("hover marquee on a non-clip board is unchanged (holds and pace from CRAWL)", () => {
    const b = board({ marquee: true });
    b.set(LONG, { animate: false });
    expect(isLive(b)).toBe(false);                               // no hover, no crawl
    b.hover(true);
    expect(isLive(b)).toBe(true);
    run(CRAWL.firstHold - 50);
    expect(scroll(b)).toBe(0);
    const n = drawsIn(b, 50 + 10 * CRAWL.dotMs);
    expect(scroll(b)).toBeGreaterThan(8);
    expect(scroll(b)).toBeLessThan(12);
    expect(n).toBeGreaterThan(Math.ceil((50 + 10 * CRAWL.dotMs) / CRAWL_FRAME_MS) + 10);   // not capped
    b.hover(false);
    expect(scroll(b)).toBe(0);
    run(100);
    expect(isLive(b)).toBe(false);
  });
});
