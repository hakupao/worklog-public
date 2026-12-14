import { bezier } from "../../led/ease";
import { degrade } from "../../motion/perf";
import { d, DUR, EASE, reduced } from "../../motion/tokens";
import type { ChartLayout, Geom } from "./chart";

/* 此刻's canvases tween only what a poll changed (motion r2b 设计 §5), over d(DUR.base) on EASE.out, with no ghost of
   the old picture. The run chart compares each track × machine's dot coverage with the last draw's: 里 fades a changed
   dot's brightness (its coverage), 表 grows / shrinks a bar run's length dot by dot. Nothing moves when only the
   minute, the hover, the size, the world or the language changed (the coverage is the same, or the axis is another
   one). The callers also skip an answer the data-change judgment skipped (a remount's, a language's, the user's own
   write's: answerJustSkipped, 设计 §4.2). */

const easeOut = bezier(EASE.out);
const ON = 0.02;                                  // drawOmote / drawUra's "dot is lit" threshold

export interface CovSnap { world: string; ndot: number; h0: number; h1: number; cov: Map<string, Float32Array> }
const keyOf = (taskId: string | null, m: string) => `${taskId ?? "-"}|${m}`;

export function covSnap(L: ChartLayout, g: Geom, world: string): CovSnap {
  const cov = new Map<string, Float32Array>();
  L.tracks.forEach((tr, ti) => L.machines.forEach((m, mi) => cov.set(keyOf(tr.taskId, m), g.cov[ti][mi])));
  return { world, ndot: g.ndot, h0: L.h0, h1: L.h1, cov };
}

/** Same world, dot count and hours: one picture's coverage can turn into the other's. */
export const sameAxis = (a: CovSnap, b: CovSnap): boolean => a.world === b.world && a.ndot === b.ndot && a.h0 === b.h0 && a.h1 === b.h1;

/** True when `b` differs from `a` on the same axis. */
export function covChanged(a: CovSnap, b: CovSnap): boolean {
  if (!sameAxis(a, b)) return false;
  for (const [k, v] of b.cov) {
    const o = a.cov.get(k);
    if (!o) { if (v.some((x) => x > ON)) return true; continue; }
    for (let i = 0; i < v.length; i++) if (Math.abs(v[i] - o[i]) > 0.01) return true;
  }
  return false;
}

/** The geometry `g` with its coverage between `from` and g's own at eased progress e. */
export function covAt(L: ChartLayout, g: Geom, from: CovSnap, e: number, world: string): Geom {
  const cov = L.tracks.map((tr, ti) => L.machines.map((m, mi) => {
    const to = g.cov[ti][mi], o = from.cov.get(keyOf(tr.taskId, m)) ?? new Float32Array(to.length), out = new Float32Array(to.length);
    if (world !== "omote") { for (let i = 0; i < to.length; i++) out[i] = o[i] + (to[i] - o[i]) * e; return out; }
    // 表: a run's new dots appear left to right, its dropped dots go right to left — its length tweens
    const add: number[] = [], drop: number[] = [];
    for (let i = 0; i < to.length; i++) {
      out[i] = to[i];
      if (to[i] > ON && o[i] <= ON) add.push(i); else if (to[i] <= ON && o[i] > ON) drop.push(i);
    }
    add.forEach((i, k) => { if (e < (k + 1) / add.length) out[i] = 0; });
    drop.forEach((i, k) => { if (e < (drop.length - k) / drop.length) out[i] = o[i]; });
    return out;
  }));
  return { ...g, cov };
}

/** Canvas tweens run: not under reduced(), and from degrade 2 a canvas only redraws (设计 §3.3, §3.4). */
export const canTween = () => !reduced() && degrade() < 2;

/** Runs `paint(e)` every frame for d(DUR.base) (e eased 0 → 1); a newer tween on the same key replaces it. */
let running = new Map<object, number>();
export function tween(key: object, paint: (e: number) => void): void {
  cancelAnimationFrame(running.get(key) ?? 0);
  const ms = d(DUR.base), t0 = performance.now();
  const step = () => {
    // reduced() turned on mid-way (the 动效 switch): straight to the end picture
    const u = reduced() ? 1 : Math.min(1, (performance.now() - t0) / ms);
    if (u < 1) running.set(key, requestAnimationFrame(step)); else running.delete(key);
    paint(easeOut(u));
  };
  running.set(key, requestAnimationFrame(step));
}

/** Stops `key`'s tween (its canvas is going away, or its picture moved to another axis). */
export function cancelTween(key: object): void { cancelAnimationFrame(running.get(key) ?? 0); running.delete(key); }

/** Tests only (test/setup.ts afterEach): no tween left running. */
export function __resetTweenForTests(): void { for (const id of running.values()) cancelAnimationFrame(id); running = new Map(); }
