import { EASE } from "../motion/tokens";
import { bezier } from "./ease";

/* The 余辉 of new data (motion r2b 设计 §4.3): a newly lit dot brightens toward white and comes back down to its own
   colour over d(DUR.glow). No halo, no size (the 10/13 veto): only the dot's colour. In GLOW_STEPS steps, so the
   sprite cache holds at most 16 brightened colours per colour. Shared by the board and the uptime board (O4). */

export const GLOW_STEPS = 16, GLOW_WHITE = 0.6;
/** The user's curve (设计 §13 第 1 条): full for ~400ms, half at the middle, gone at the end. */
export const GLOW_EASE = EASE.inOut;
const curve = bezier(GLOW_EASE);

/** How far above normal a glow is, 1 → 0 in whole 1/GLOW_STEPS; 0 once `elapsedMs` reaches `totalMs`. (The bisection
 *  lands a hair off 0.5 at the middle: the epsilon keeps that step on 8/16, not 9/16.) */
export function glowLevel(elapsedMs: number, totalMs: number): number {
  if (!(totalMs > 0) || elapsedMs >= totalMs) return 0;
  const u = Math.max(0, elapsedMs / totalMs);
  return Math.ceil((1 - curve(u)) * GLOW_STEPS - 1e-4) / GLOW_STEPS;
}

const hot = new Map<string, string>();
/** `hex` (#rrggbb) moved GLOW_WHITE·k of the way to white, cached by (hex, k); anything else comes back as it is. */
export function brighten(hex: string, k: number): string {
  const key = `${hex}|${k}`, hit = hot.get(key);
  if (hit) return hit;
  const n = parseInt(hex.slice(1), 16), f = GLOW_WHITE * k;
  const ch = (v: number) => Math.round(v + (255 - v) * f).toString(16).padStart(2, "0");
  const out = /^#[0-9a-f]{6}$/i.test(hex) ? `#${ch(n >> 16)}${ch((n >> 8) & 255)}${ch(n & 255)}` : hex;
  hot.set(key, out);
  return out;
}

/** Tests only (test/setup.ts afterEach): drop the brighten cache. */
export function __resetGlowForTests(): void { hot.clear(); }
