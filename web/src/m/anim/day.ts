import { useLayoutEffect, useRef, type RefObject } from "react";
import { swapIn } from "../../motion/swap";
import { d, DUR, EASE, rankDelay, SETTLE } from "../../motion/tokens";
import { reducedMotion } from "../motion";

/** MD (设计 §6.2–6.3): a day / range change on the phone swaps the page's content in from its direction. Pure DOM +
 *  WAAPI. */

const canAnimate = () => !reducedMotion() && typeof HTMLElement.prototype.animate === "function";

/** The last ‹ › / swipe / range change that asked for a swap: its direction (0 = a range) and when. It lives at most
 *  SETTLE.cap (the data it asked for may never come) and is used once. */
let intent: { dir: -1 | 0 | 1; at: number } = { dir: 0, at: -Infinity };
export function daySwapIntent(dir: -1 | 0 | 1): void { intent = { dir, at: performance.now() }; }

/** The content rows of a page stack: its controls (the day nav, a Seg, a search box), sheets and copies excluded; a
 *  group gives its rows; a caption with a Seg beside it (统计 每天) gives its title only, the Seg staying put as a control. */
function contentOf(stack: HTMLElement): HTMLElement[] {
  return [...stack.children].flatMap((c) => (c.matches(".m-daynav,.m-seg,.m-scrim,.m-sheet,input,[data-ghost]") ? []
    : c.classList.contains("m-grp") ? [...c.children] : c.classList.contains("m-capseg") ? [...c.children].filter((x) => !x.matches(".m-seg")) : [c])).filter((e): e is HTMLElement => e instanceof HTMLElement && !e.hasAttribute("data-ghost"));
}

const world = () => (document.documentElement.dataset.mTheme === "dark" ? "ura" : "omote");

/** When the page first shows real data (`ready`: loaded, not a kept placeholder) for a new `key` (a day, a range)
 *  within an intent, its content rows come in with swapIn (dir × 16px sideways, or the world's dir-0 entrance for a
 *  range), staggered top to bottom by rankDelay. The first data shown, the same key again, or no live intent: nothing. */
export function useDaySwap(ref: RefObject<HTMLElement | null>, key: string, ready: boolean): void {
  const shown = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!ready) return;
    const was = shown.current;
    shown.current = key;
    if (was === null || was === key || !ref.current || performance.now() - intent.at > SETTLE.cap) return;
    const dir = intent.dir;
    intent = { dir: 0, at: -Infinity };
    if (!canAnimate()) return;
    const w = world();
    for (const el of contentOf(ref.current)) rankDelay(el, (ms) => swapIn(el, w, dir, ms));
  }, [key, ready]); // eslint-disable-line react-hooks/exhaustive-deps -- the ref is read when it runs
}

/** MD2 (设计 §6.3): at most this far the content follows the finger. A distance, not a time. */
const DRAG_MAX_PX = 48;
/** Each stack being dragged: where its content is held now. */
let drag = new WeakMap<HTMLElement, number>();

/** The content follows a clearly horizontal swipe (|dx| ≥ 8 and ≥ 1.5 × |dy|, then for the rest of the touch),
 *  damped to at most ±DRAG_MAX_PX. A vertical one is left alone (no transform: the page scrolls). A swap or a return
 *  still running on the content is finished first: the finger holds it from where it is now. */
export function dragMove(stack: HTMLElement, dx: number, dy: number): void {
  if (!canAnimate()) return;
  const started = drag.has(stack);
  if (!started && (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 1.5)) return;
  const x = DRAG_MAX_PX * Math.tanh(dx / (DRAG_MAX_PX * 3));
  drag.set(stack, x);
  for (const el of contentOf(stack)) {
    // an endless one (a spinner) cannot finish and throws: it is left running
    if (!started) el.getAnimations?.().forEach((a) => { try { a.finish(); } catch { /* infinite: not ours */ } });
    el.style.transform = `translateX(${x}px)`;
  }
}

/** The touch ended: the content goes back from where it was held — EASE.out when the gesture turned the day (a
 *  swipe; at a date limit too: nothing swaps in then), EASE.spring when it did not. */
export function dragEnd(stack: HTMLElement, went: boolean): void {
  const x = drag.get(stack);
  if (x === undefined) return;
  drag.delete(stack);
  for (const el of contentOf(stack)) {
    el.style.transform = "";
    if (canAnimate()) el.animate([{ transform: `translateX(${x}px)` }, { transform: "none" }], { duration: d(DUR.base), easing: went ? EASE.out : EASE.spring });
  }
}

export function __resetDayAnimForTests(): void {
  intent = { dir: 0, at: -Infinity };
  drag = new WeakMap();
}
