import { useLayoutEffect, useState, type DependencyList, type RefObject } from "react";

export const GAP = 4, EDGE = 8;
export type PopPos = { left: number; top: number; minWidth: number };

/** Where a portalled popover (Listbox's list, DateField's panel) sits: under the field's box, flipped above when it
 *  would leave the viewport (and that fits), else clamped into it; left-aligned and clamped too. Again on resize /
 *  capture-scroll (a drawer's body scrolls under it). `box` = the field as drawn; `minW` = the popup's floor for that
 *  box (Listbox: the field, ≥200px; the date panel: 0 — its own width). null while closed or not yet measured. */
export function usePopPlace(open: boolean, pop: RefObject<HTMLElement | null>, box: () => DOMRect | null,
  minW: (box: DOMRect, vw: number) => number, deps: DependencyList): PopPos | null {
  const [pos, setPos] = useState<PopPos | null>(null);
  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    const place = () => {
      const el = pop.current, b = box();
      if (!el || !b) return;
      const vw = window.innerWidth, vh = window.innerHeight;
      const minWidth = minW(b, vw), w = Math.max(el.offsetWidth, minWidth), h = el.offsetHeight;
      let top = b.bottom + GAP;
      if (top + h > vh - EDGE) top = b.top - GAP - h >= EDGE ? b.top - GAP - h : Math.max(EDGE, vh - h - EDGE);
      const left = Math.max(EDGE, Math.min(b.left, vw - w - EDGE));
      setPos((o) => (o && o.left === left && o.top === top && o.minWidth === minWidth ? o : { left, top, minWidth }));
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  return pos;
}
