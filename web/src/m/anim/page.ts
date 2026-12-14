import { d, DUR, EASE } from "../../motion/tokens";
import { reducedMotion } from "../motion";
import { dropAfter, ghostOf } from "./ghost";

/** MR2 (设计 §4.1): a tab change crossfades the page; the top bar and the tab bar hold still. The first page, a page
 *  of the same tab with another parameter (timeline 换日) and reduced motion do not fade. */

/** The tab the shell last showed; −1 = none yet (a fresh shell). */
let lastTab = -1;
const canAnimate = () => !reducedMotion() && typeof HTMLElement.prototype.animate === "function";

/** The leaving page (main's ref cleanup, while it is still laid out): a copy of it fades out in its place, fixed to the
 *  viewport. It fades from the page's opacity now: a tab change during the last one's fade-in leaves a page part-way
 *  in, and a clone does not carry that animation. */
export function pageLeave(main: HTMLElement, toTab: number): void {
  if (!canAnimate() || lastTab < 0 || toTab === lastTab) return;
  const now = parseFloat(getComputedStyle(main).opacity), from = Number.isFinite(now) ? now : 1;
  const g = ghostOf(main, { fixed: true });
  if (!g) return;
  dropAfter(g.animate([{ opacity: from }, { opacity: 0 }], { duration: d(DUR.quick), easing: EASE.out, fill: "forwards" }), g);
}

/** The page that came in (the shell's layout effect on a page change): it fades in under the leaving copy. Also records
 *  the tab for the next change. */
export function pageEnter(main: HTMLElement | null, tab: number): void {
  const from = lastTab;
  lastTab = tab;
  if (!main || from < 0 || from === tab || !canAnimate()) return;
  main.animate([{ opacity: 0 }, { opacity: 1 }], { duration: d(DUR.quick), easing: EASE.out, fill: "backwards" });
}

/** The shell unmounted (设计 §4.1): the next shell's first page is a first page, not a tab change. */
export function resetPageAnim(): void { lastTab = -1; }
export function __resetPageAnimForTests(): void { resetPageAnim(); }
