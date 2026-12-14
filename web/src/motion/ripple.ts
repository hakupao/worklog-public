import { d } from "./tokens";

/** Where the last language switch was clicked (§6: the ripple's centre). V2App's setLang writes it next to
 *  led/motion's `motion.origin` (this module is reachable from the phone bundle and must not import led/). */
let origin: { x: number; y: number } | null = null;
export function setOrigin(o: { x: number; y: number } | null): void { origin = o; }

/** An element's language-switch delay: its distance from the origin over the viewport diagonal × 600ms × k (the
 *  data wave after the refetch: k = 0.5). The distance is capped at the diagonal, so a board far below the fold waits
 *  no longer than one at the screen's far corner. No origin: measured from the left edge's middle. */
export function rippleMs(el: Element, k: number): number {
  const O = origin ?? { x: 0, y: window.innerHeight / 2 }, r = el.getBoundingClientRect();
  const diag = Math.hypot(window.innerWidth, window.innerHeight);
  return d((Math.min(Math.hypot(r.left + r.width / 2 - O.x, r.top + r.height / 2 - O.y), diag) / diag) * 600 * k);
}

/** Wholly outside the viewport (a board far below the fold): the switch paints it at once, without an fx — hundreds of
 *  them reaching the capped delay in one frame would be a spike (Win11), and nobody sees them move. */
export function offScreen(el: Element): boolean {
  const r = el.getBoundingClientRect();
  return r.bottom < 0 || r.right < 0 || r.top > window.innerHeight || r.left > window.innerWidth;
}
