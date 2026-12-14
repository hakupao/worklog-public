import { useRef, type TouchEvent } from "react";
import { dragEnd, dragMove } from "../anim/day";
import { swipeOf } from "../format";

/** Left / right swipes on a page body; ignored when they start in a text field or an open
 *  sheet (a swipe there must not change the page's date underneath it). */
export function useSwipe(onSwipe: (dir: 1 | -1) => void) {
  const start = useRef<{ x: number; y: number } | null>(null);
  return {
    onTouchStart: (e: TouchEvent) => {
      const p = e.touches[0];
      start.current = (e.target as Element).closest("input,textarea,.m-sheet,.m-scrim") || !p ? null : { x: p.clientX, y: p.clientY };
    },
    // MD2 (设计 §6.3): the content follows the finger; never preventDefault, so a vertical drag still scrolls
    onTouchMove: (e: TouchEvent) => {
      const s = start.current, p = e.touches[0];
      if (s && p) dragMove(e.currentTarget as HTMLElement, p.clientX - s.x, p.clientY - s.y);
    },
    onTouchEnd: (e: TouchEvent) => {
      const s = start.current, p = e.changedTouches[0];
      start.current = null;
      if (!s || !p) return;
      const dir = swipeOf(p.clientX - s.x, p.clientY - s.y);
      dragEnd(e.currentTarget as HTMLElement, dir !== 0);   // by the gesture, not by whether the date could change
      if (dir !== 0) onSwipe(dir);
    },
    // the system took the touch (a scroll began, a call came in): the content goes back, the day stays
    onTouchCancel: (e: TouchEvent) => {
      start.current = null;
      dragEnd(e.currentTarget as HTMLElement, false);
    },
  };
}
