import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { d, DUR, EASE, reduced } from "./tokens";

/* Expand / collapse (§9). Imports only ./tokens: safe for the phone bundle too. */

/** A block that opens and folds away: open grows it from 0 to its height with opacity (DUR.base, EASE.out); close
 *  folds it to 0 (DUR.quick, EASE.in, inert meanwhile) and only then reports `mounted: false`. Content that grew or
 *  shrank while it opened ends with a tap tween to its new height (EASE.out), no jump. Clipped while it runs
 *  (`overflow-y: clip`: unlike hidden, a focused input inside cannot scroll the box; x stays visible). A change mid-way starts from the
 *  height seen. Mounted open at first: no animation. Reduced motion or no WAAPI: in and out at once. The caller renders
 *  its block while `mounted` and puts `ref` on it. */
export function useExpand(ref: RefObject<HTMLElement | null>, open: boolean): { mounted: boolean } {
  const instant = reduced() || typeof HTMLElement.prototype.animate !== "function";
  const [mounted, setMounted] = useState(open);
  const [prev, setPrev] = useState(open);
  // derived during render (as usePresence): the render that opens already mounts; an instant close unmounts at once
  if (open !== prev) {
    setPrev(open);
    if (open) setMounted(true);
    else if (instant) setMounted(false);
  }
  const run = useRef<{ a: Animation; overflow: string } | null>(null);
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    const el = ref.current;
    if (instant) return;
    if (!el) { if (!open) setMounted(false); return; }      // nothing to fold: just go
    const was = run.current;
    // mid-way: where it is seen (height, opacity), then the plain box
    const seen = was ? { h: el.getBoundingClientRect().height, o: Number(getComputedStyle(el).opacity) || 0 } : null;
    if (was) { was.a.cancel(); run.current = null; }
    const overflow = was ? was.overflow : el.style.overflowY;
    const full = el.getBoundingClientRect().height;
    if (open) el.removeAttribute("inert"); else el.setAttribute("inert", "");
    el.style.overflowY = "clip";                              // vertical only: sideways overhang stays visible
    const a = el.animate(
      open ? { height: [`${seen?.h ?? 0}px`, `${full}px`], opacity: [seen?.o ?? 0, 1] } : { height: [`${seen?.h ?? full}px`, "0px"], opacity: [seen?.o ?? 1, 0] },
      open ? { duration: d(DUR.base), easing: EASE.out } : { duration: d(DUR.quick), easing: EASE.in, fill: "forwards" },
    );
    // content that changed height while it opened (a list landing mid-way) ends with a tap tween from the height
    // reached to the box's own height now (the run's effect gone, so measured as `full` was), still clipped
    const end = (a: Animation, to: number) => {
      run.current = { a, overflow };
      a.finished.then(() => {
        if (run.current?.a !== a) return;
        const h = open && el.isConnected ? el.getBoundingClientRect().height : to;
        // reduced motion turned on meanwhile: no tween, the box just stays at its own height
        if (Math.abs(h - to) >= 0.5 && !reduced()) { end(el.animate({ height: [`${to}px`, `${h}px`] }, { duration: d(DUR.tap), easing: EASE.out }), h); return; }
        run.current = null;
        el.style.overflowY = overflow;
        if (!open) setMounted(false);
      }, () => {});
    };
    end(a, full);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- runs on each open / close
  return { mounted };
}
