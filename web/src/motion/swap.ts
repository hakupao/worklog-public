import { d, DUR, EASE, reduced } from "./tokens";

/** A replacement's entrance (§4), plain WAAPI on any element (a canvas too). dir ≠ 0: from dir × 16px sideways (both
 *  worlds; a 里 board is painted by its caller first). dir 0: 表 a 4px rise; 里 "plain" (hand-drawn canvases) an
 *  opacity fade; 里 "board" nothing here — the Led rolls the board in from blank itself. */
export function swapIn(el: Element, world: "ura" | "omote", dir: -1 | 0 | 1, delay = 0, kind: "board" | "plain" = "plain"): void {
  if (reduced() || typeof (el as HTMLElement).animate !== "function") return;
  let from: Keyframe;
  if (dir !== 0) from = { opacity: 0, transform: `translateX(${dir * 16}px)` };
  else if (world === "omote") from = { opacity: 0, transform: "translateY(4px)" };
  else if (kind === "board") return;
  else from = { opacity: 0 };
  const to: Keyframe = "transform" in from ? { opacity: 1, transform: "none" } : { opacity: 1 };
  (el as HTMLElement).animate([from, to], { duration: d(DUR.base), delay, easing: EASE.out, fill: "backwards" });
}
