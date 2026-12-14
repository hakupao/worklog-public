/** Motion tokens (docs/design/2026-11-09-motion-design.md §2): the only durations and curves motion code may use.
 *  Every duration goes through d(), so the speed setting slows it too. This module imports nothing: the phone bundle
 *  reaches it (presence, Listbox, Sheet) and must never reach led/ (test/m/boundary). */
/** glow: a new data answer's 余辉 (里 dots, 表 underline, the uptime flash); phosphor: 里 put-out dots' amber decay
 *  (motion r2b 设计 §2). Canvas / WAAPI lengths only: no CSS variable (cssVars) carries them. */
export const DUR = { tap: 120, quick: 180, base: 260, enter: 220, slow: 420, scene: 900, glow: 2000, phosphor: 300 } as const;
export const EASE = {
  out: "cubic-bezier(.23,1,.32,1)",    // 进入、补间
  in: "cubic-bezier(.55,0,1,.45)",     // 离开
  inOut: "cubic-bezier(.65,0,.35,1)",  // 位移、扫过
  spring: "cubic-bezier(.34,1.36,.64,1)",
} as const;
export const STAGGER = { step: 24, max: 180 } as const;   // 错开：按序号 × 24ms，最多 180ms
/** settle (§4): the shortest a trigger's window lasts once armed, and the cap that always ends it. `compose`: the cap
 *  of an intent into the report composer, whose queries settle does not watch (it ends itself when its preview lands). */
export const SETTLE = { min: 900, cap: 3000, compose: 1500 } as const;
/** Waits that end a motion if nothing happens: not animation lengths, so not speed-scaled (motion r2a 设计 §2).
 *  `commit`: the longest a fade round waits for its DOM change, and the time the shell's lang effect has to follow a
 *  language key. `optimistic`: how long a plan row's optimistic tick waits for the row's data to change (a failed or
 *  dropped write) before it goes back. `landed`: how long after a network answer with new data a board's text change
 *  counts as caused by it; also the tail of the user's own write window and answerJustSkipped()'s window (r2b 设计 §2). */
export const LIMIT = { commit: 1000, optimistic: 5000, landed: 1500 } as const;

/** motion.speed (led/motion), wired in by V2App. */
let speedOf = () => 1;
export const setSpeedSource = (f: () => number) => { speedOf = f; };
export const d = (ms: number) => ms / (speedOf() || 1);

/** The system's "reduce motion"; false where there is no matchMedia (jsdom). */
export const osReduced = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
/** The app's reduce-motion answer: the system setting, or the 动效 switch once V2App / MobileApp inject it. */
let reducedOf: () => boolean = osReduced;
export const setReducedSource = (f: () => boolean) => { reducedOf = f; };
export const reduced = () => reducedOf();

/** The CSS duration variables at a given speed (V2App writes them on <html>). */
export function cssVars(speed: number): Record<string, string> {
  const s = speed || 1, out: Record<string, string> = {};
  for (const k of ["tap", "quick", "base", "enter", "slow"] as const) out[`--d-${k}`] = `${DUR[k] / s}ms`;
  return out;
}

/** Row-order stagger: elements queued in one frame are measured together (one layout read for the batch), ranked
 *  by top then left among the visible ones, and each callback gets min(rank × step, max), speed-scaled. An element
 *  outside the viewport gets the max. */
let queue: { el: Element; cb: (ms: number) => void }[] = [];
let pending = 0;
export function rankDelay(el: Element, cb: (ms: number) => void): void {
  queue.push({ el, cb });
  if (pending) return;
  pending = requestAnimationFrame(() => {
    pending = 0;
    const batch = queue.splice(0), vh = window.innerHeight, vw = window.innerWidth;
    const m = batch.map((q) => ({ q, r: q.el.getBoundingClientRect() }));
    const vis = m.filter(({ r }) => r.width > 0 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw)
      .sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left);
    const rank = new Map(vis.map((v, i) => [v.q, i]));
    for (const { q } of m) { const k = rank.get(q); q.cb(d(k === undefined ? STAGGER.max : Math.min(k * STAGGER.step, STAGGER.max))); }
  });
}

/** Tests only (motion/testing): drop the queued batch and its frame, speed back to 1. */
export function __resetTokensForTests(): void {
  if (pending) cancelAnimationFrame(pending);
  pending = 0; queue = [];
  speedOf = () => 1;
}
