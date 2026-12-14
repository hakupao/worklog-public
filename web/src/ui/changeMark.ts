import { GLOW_EASE } from "../led/glow";
import { degrade } from "../motion/perf";
import { d, DUR, reduced } from "../motion/tokens";

/* 表's 余辉 (motion r2b 设计 §4.4): a 1px underline in the text's own colour under a changed ink twin, fading to
   transparent over d(DUR.glow). The class `chg` turns the underline on (v2.css); the animation only fades its colour.
   Counted per ink, not read off getAnimations(): the ink's own swap slide may still run when an underline ends, and a
   `chg` left behind would be a solid line for good (the decoration colour falls back to currentcolor). */

const live = new WeakMap<HTMLElement, number>();

/** <Led> in 表, for a text change new data caused. Nothing under reduced(), at degrade 3, or without WAAPI. */
export function markChange(ink: HTMLElement): void {
  if (reduced() || degrade() >= 3 || typeof ink.animate !== "function") return;
  const col = getComputedStyle(ink).color;
  ink.classList.add("chg");
  live.set(ink, (live.get(ink) ?? 0) + 1);
  const a = ink.animate([{ textDecorationColor: col }, { textDecorationColor: "transparent" }], { duration: d(DUR.glow), easing: GLOW_EASE });
  const end = () => {
    const n = (live.get(ink) ?? 1) - 1;
    if (n > 0) live.set(ink, n);
    else { live.delete(ink); ink.classList.remove("chg"); }
  };
  a.finished.then(end, end);
}
