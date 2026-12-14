import type { Board, Dot } from "./board";
import { cl, eio, lerp } from "./ease";

/** The board effects that exist (motion §10: fixed — flicker for the opening, morph for language, roll for data). */
export type BoardFx = "flicker" | "morph" | "roll" | "none";

export type FxDraw = (b: Board, A: Dot[], B: Dot[], u: number, ms: number, dur: number) => void;


// Fluorescent-starter curve: dark, two or three uneven flashes, then steady.
const K: [number, number][] = [[0, 0], [0.07, 0.9], [0.13, 0.06], [0.22, 0], [0.3, 0.55], [0.37, 0.12], [0.52, 1], [1, 1]];
export function flickerLevel(v: number): number {
  if (v <= 0) return 0;
  for (let i = 1; i < K.length; i++) if (v <= K[i][0]) { const [t0, a] = K[i - 1], [t1, b] = K[i]; return lerp(a, b, (v - t0) / (t1 - t0)); }
  return 1;
}

const byXY = (p: { x: number; y: number }, q: { x: number; y: number }) => p.x - q.x || p.y - q.y;
/** Old dots to new dots, one to one in reading order; when the counts differ, proportional indexing
 *  makes one old dot feed several new ones (split) or several land on one (merge). */
export function pairDots<T extends { x: number; y: number }>(A: T[], B: T[]): [T | null, T | null][] {
  const a = A.slice().sort(byXY), c = B.slice().sort(byXY), m = Math.max(a.length, c.length), out: [T | null, T | null][] = [];
  for (let k = 0; k < m; k++) out.push([a.length ? a[Math.floor((k * a.length) / m)] : null, c.length ? c[Math.floor((k * c.length) / m)] : null]);
  return out;
}

/** Pairs dots per slot (by identity, not position): a slot on one side only — a module hidden in 表 —
 *  yields one-sided pairs, so its dots burn out (or ignite) instead of shifting every later slot. */
export function pairSlots<S, T extends { x: number; y: number }>(A: Map<S, T[]>, B: Map<S, T[]>): [T | null, T | null][] {
  const out: [T | null, T | null][] = [];
  for (const s of new Set([...A.keys(), ...B.keys()])) out.push(...pairDots(A.get(s) ?? [], B.get(s) ?? []));
  return out;
}

// motion-exempt: the LED fx lengths (design §2), board time — Board.frame scales them by speed
const DUR: Partial<Record<BoardFx, number>> = { roll: 460, flicker: 1150, morph: 1000 };
export function fxDuration(fx: BoardFx, b: Pick<Board, "prev" | "cur">): number {
  if (fx === "flicker" && b.prev && !b.prev.w) return 760;
  return DUR[fx] ?? 460;
}

export const FX: Partial<Record<BoardFx, FxDraw>> = {
  flicker(b, A, Bd, u) {
    const blank = !A.length, off = (b.rc ? b.rc.top / window.innerHeight : 0) * 0.1;   // rows lag by ~0.1, one shared beat
    if (!blank && u < 0.16) { const v = u / 0.16; A.forEach((d) => b.dot(d.x, d.y, d.c, (1 - v) * (1 - v), 1, 1 + v)); return; }
    const v = blank ? u : (u - 0.36) / 0.64; if (v < 0) return;
    const I = flickerLevel(cl(v - off));
    Bd.forEach((d) => b.dot(d.x, d.y, d.c, I, 1, I > 0.95 ? 1 : 1.5));
  },
  morph(b, A, Bd, u) {
    if (!b.pd!.pairs) b.pd!.pairs = pairDots(A, Bd);
    const nx = Math.max(1, b.nx);
    for (const [a, c] of b.pd!.pairs) {
      if (a && c) {
        const v = eio(cl((u - (a.x / nx) * 0.3) / 0.7)), s = Math.sin(Math.PI * v);
        b.dot(lerp(a.x, c.x, v), lerp(a.y, c.y, v) - s * (1.5 + Math.abs(c.x - a.x) * 0.04), v < 0.5 ? a.c : c.c, 1, 1 - 0.35 * s, 1 + 0.9 * s);
      } else if (a) { const v = cl(u / 0.45); b.dot(a.x, a.y, a.c, 1 - v, 1 + 0.4 * Math.sin(Math.PI * v), 1 + v); }
      else if (c) { const v = cl((u - 0.3 - (c.x / nx) * 0.3) / 0.4); b.dot(c.x, c.y, c.c, v, 1, 2 - v); }
    }
  },
};
