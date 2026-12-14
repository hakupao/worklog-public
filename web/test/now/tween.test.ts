// motion r2b 设计 §5.2: 此刻's run chart tweens only the coverage a poll changed. The pure parts (the snapshot of a
// draw's coverage, "did it change on the same axis", the picture in between) and the frame loop.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bezier } from "../../src/led/ease";
import { DUR, EASE, osReduced, setReducedSource, setSpeedSource } from "../../src/motion/tokens";
import type { ChartLayout, Geom } from "../../src/pages/now/chart";
import { cancelTween, covAt, covChanged, covSnap, tween } from "../../src/pages/now/tween";

/** A layout with one machine and the given tracks, and its geometry with one coverage row per track. */
function chart(rows: Record<string, number[]>, o: { h0?: number; h1?: number } = {}): { L: ChartLayout; g: Geom } {
  const ids = Object.keys(rows);
  const L = { tracks: ids.map((taskId) => ({ taskId: taskId === "-" ? null : taskId })), machines: ["mac"], h0: o.h0 ?? 9, h1: o.h1 ?? 21 } as unknown as ChartLayout;
  const g = { ndot: rows[ids[0]].length, cov: ids.map((k) => [Float32Array.from(rows[k])]) } as unknown as Geom;
  return { L, g };
}
const snap = (rows: Record<string, number[]>, world = "ura", o: { h0?: number; h1?: number } = {}) => { const { L, g } = chart(rows, o); return covSnap(L, g, world); };
const arr = (a: Float32Array) => Array.from(a, (v) => Math.round(v * 1000) / 1000);

describe("covChanged (设计 §5.2)", () => {
  it("another world, dot count or hour axis is another picture, not a change", () => {
    const a = snap({ T: [0, 1, 0, 0] });
    expect(covChanged(a, snap({ T: [0, 1, 1, 0] }, "omote"))).toBe(false);
    expect(covChanged(a, snap({ T: [0, 1, 1, 0, 0] }))).toBe(false);
    expect(covChanged(a, snap({ T: [0, 1, 1, 0] }, "ura", { h0: 8 }))).toBe(false);
    expect(covChanged(a, snap({ T: [0, 1, 1, 0] }, "ura", { h1: 22 }))).toBe(false);
  });
  it("a dot's coverage moved on the same axis: a change", () => {
    expect(covChanged(snap({ T: [0, 1, 0, 0] }), snap({ T: [0, 1, 0.5, 0] }))).toBe(true);
    expect(covChanged(snap({ T: [0, 1, 0.5, 0] }), snap({ T: [0, 1, 0.505, 0] }))).toBe(false);   // under 0.01: float noise
  });
  it("a new track with a lit dot is a change; a new track that is all dark is not", () => {
    expect(covChanged(snap({ T: [0, 1, 0, 0] }), snap({ T: [0, 1, 0, 0], U: [0, 0, 0.6, 0] }))).toBe(true);
    expect(covChanged(snap({ T: [0, 1, 0, 0] }), snap({ T: [0, 1, 0, 0], U: [0, 0, 0.01, 0] }))).toBe(false);
  });
  it("the same coverage (a minute repaint, a hover, a language) is not a change", () => {
    expect(covChanged(snap({ T: [0, 1, 0.5, 0], "-": [1, 0, 0, 0] }), snap({ T: [0, 1, 0.5, 0], "-": [1, 0, 0, 0] }))).toBe(false);
  });
});

describe("covAt (设计 §5.2 画法)", () => {
  it("里: every dot goes linearly from the old coverage to the new one", () => {
    const from = snap({ T: [0, 1, 0, 0] });
    const { L, g } = chart({ T: [0, 1, 1, 0.5] });
    expect(arr(covAt(L, g, from, 0, "ura").cov[0][0])).toEqual([0, 1, 0, 0]);
    expect(arr(covAt(L, g, from, 0.5, "ura").cov[0][0])).toEqual([0, 1, 0.5, 0.25]);
    expect(arr(covAt(L, g, from, 1, "ura").cov[0][0])).toEqual([0, 1, 1, 0.5]);
    expect(arr(covAt(L, g, snap({ U: [1, 1, 1, 1] }), 0.5, "ura").cov[0][0])).toEqual([0, 0.5, 0.5, 0.25]);   // T is a new track: from dark
  });
  it("表: a run's new dots appear left to right, its dropped dots go right to left", () => {
    const grow = covAt(...Object.values(chart({ T: [1, 1, 1, 1] })) as [ChartLayout, Geom], snap({ T: [1, 0, 0, 0] }), 0.5, "omote");
    expect(arr(grow.cov[0][0])).toEqual([1, 1, 0, 0]);                 // 3 new dots: in at e ≥ 1/3, 2/3, 1, from the left
    const shrink = covAt(...Object.values(chart({ T: [1, 0, 0, 0] })) as [ChartLayout, Geom], snap({ T: [1, 1, 1, 1] }), 0.5, "omote");
    expect(arr(shrink.cov[0][0])).toEqual([1, 1, 1, 0]);               // 3 dropped dots: out at e ≥ 1/3, 2/3, 1, from the right
    const { L, g } = chart({ T: [1, 1, 1, 1] });
    expect(arr(covAt(L, g, snap({ T: [1, 0, 0, 0] }), 0, "omote").cov[0][0])).toEqual([1, 0, 0, 0]);
    expect(arr(covAt(L, g, snap({ T: [1, 0, 0, 0] }), 1, "omote").cov[0][0])).toEqual([1, 1, 1, 1]);
  });
});

describe("tween (设计 §5.2)", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] }); });
  afterEach(() => { vi.useRealTimers(); setReducedSource(osReduced); setSpeedSource(() => 1); });

  it("paints every frame for d(DUR.base), eased EASE.out, ending at 1; then no frame is left", () => {
    setSpeedSource(() => 0.5);                                         // d(): twice as long
    const es: number[] = [], k = {};
    tween(k, (e) => es.push(e));
    vi.advanceTimersByTime(DUR.base);                                  // 1× the length: about half way at 0.5 speed
    const ease = bezier(EASE.out);
    expect(es.at(-1)).toBeGreaterThan(ease(0.4));
    expect(es.at(-1)).toBeLessThan(ease(0.55));
    vi.advanceTimersByTime(DUR.base + 50);
    expect(es.at(-1)).toBe(1);
    expect(es.every((e, i) => i === 0 || e >= es[i - 1])).toBe(true);
    const n = es.length;
    vi.advanceTimersByTime(500);
    expect(es.length).toBe(n);                                         // done: no frame after the end
  });
  it("a newer tween on the same key replaces the one in flight; another key runs on", () => {
    const a: number[] = [], b: number[] = [], c: number[] = [], k = {}, other = {};
    tween(k, (e) => a.push(e));
    tween(other, (e) => c.push(e));
    vi.advanceTimersByTime(100);
    const na = a.length;
    tween(k, (e) => b.push(e));
    vi.advanceTimersByTime(DUR.base + 50);
    expect(a.length).toBe(na);                                         // the old one drew nothing more
    expect(a.at(-1)).toBeLessThan(1);
    expect(b.at(-1)).toBe(1);
    expect(c.at(-1)).toBe(1);
  });
  it("cancelTween: no frame after it", () => {
    const es: number[] = [], k = {};
    tween(k, (e) => es.push(e));
    vi.advanceTimersByTime(50);
    cancelTween(k);
    const n = es.length;
    vi.advanceTimersByTime(DUR.base);
    expect(es.length).toBe(n);
    expect(() => cancelTween(k)).not.toThrow();                        // twice, or never started: nothing
    expect(() => cancelTween({})).not.toThrow();
  });
  it("reduced() turned on mid-way: the next frame is the end picture, and the last", () => {
    const es: number[] = [], k = {};
    tween(k, (e) => es.push(e));
    vi.advanceTimersByTime(50);
    expect(es.at(-1)).toBeLessThan(1);
    setReducedSource(() => true);
    vi.advanceTimersByTime(17);
    expect(es.at(-1)).toBe(1);
    const n = es.length;
    vi.advanceTimersByTime(DUR.base);
    expect(es.length).toBe(n);
  });
});
