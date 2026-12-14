export const cl = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const eio = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
/** A CSS cubic-bezier(x1,y1,x2,y2) as a function of t ∈ [0, 1] (the EASE tokens on a canvas, motion r2b 设计 §4.3). */
export function bezier(css: string): (t: number) => number {
  const [x1, y1, x2, y2] = (css.match(/-?[\d.]+/g) ?? ["0", "0", "1", "1"]).map(Number);
  const at = (a: number, b: number, s: number) => 3 * a * s * (1 - s) * (1 - s) + 3 * b * s * s * (1 - s) + s * s * s;
  return (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let lo = 0, hi = 1, s = t;
    for (let i = 0; i < 24; i++) { s = (lo + hi) / 2; if (at(x1, x2, s) < t) lo = s; else hi = s; }
    return at(y1, y2, s);
  };
}
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
