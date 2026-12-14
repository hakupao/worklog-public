import { useLayoutEffect, useRef } from "react";
import { d, DUR, EASE } from "../../motion/tokens";
import { reducedMotion } from "../motion";

/** Where a `remember` control's selection was, by its label and its option values: 统计's range Seg, remounted with its
 *  page (key={range}), still slides from the old segment (设计 §6.5). Only that one opts in: any other Seg's first
 *  render (a plan sheet per item, a tab come back to) places its thumb without a slide. */
const segAt = new Map<string, number>();

/** iOS segmented control: one pressed button per option; the whole thing is one group. The selection is one block
 *  (the thumb) that slides between segments (MP2, 设计 §6.5): placed on the pressed button, re-placed without motion
 *  when the group's size changes (the buttons are flex:1), slid when the selection changes. */
export function Seg<T extends string>({ value, options, onChange, label, remember = false }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string; remember?: boolean }) {
  const grp = useRef<HTMLDivElement>(null), thumb = useRef<HTMLSpanElement>(null);
  const at = options.findIndex(([v]) => v === value);
  const atRef = useRef(at);   // for the resize callback; written after each commit, not in render
  const was = useRef<number | null>(null);   // this instance's last selection (none before its first render)

  const key = `${label}\u0000${options.map(([v]) => v).join()}`;

  useLayoutEffect(() => {
    const g = grp.current, th = thumb.current;
    atRef.current = at;
    if (!g || !th) return;
    const prev = remember ? segAt.get(key) : was.current ?? undefined;
    was.current = at;
    if (remember) segAt.set(key, at);
    const btns = [...g.querySelectorAll<HTMLElement>(":scope>button")];
    const to = place(th, btns[at]);
    if (!to || prev === undefined || prev === at || !btns[prev] || reducedMotion() || typeof th.animate !== "function") return;
    const from = box(btns[prev]);
    th.animate([{ transform: `translateX(${from.x - to.x}px)`, width: `${from.w}px` }, { transform: "none", width: `${to.w}px` }], { duration: d(DUR.base), easing: EASE.out });
  }, [at, key, remember]);

  // the group's width changes (a rotation, a resize): the thumb follows the pressed button at once
  useLayoutEffect(() => {
    const g = grp.current, th = thumb.current;
    if (!g || !th) return;
    // Only a real change of width counts: an observer reports once right after observe(), before the first paint, and
    // that report must not end a slide just started (统计's remembered one). A slide still running on a real change
    // keeps its old width keyframes: finished first, then the thumb goes on the new box.
    let w = g.offsetWidth;
    const again = () => {
      if (g.offsetWidth === w) return;
      w = g.offsetWidth;
      th.getAnimations?.().forEach((a) => a.finish());
      place(th, g.querySelectorAll<HTMLElement>(":scope>button")[atRef.current]);
    };
    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(again);
      ro.observe(g);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", again);
    return () => window.removeEventListener("resize", again);
  }, []);

  return (
    <div ref={grp} className="m-seg" role="group" aria-label={label}>
      {options.map(([v, text]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>)}
      <span ref={thumb} className="m-seg-thumb" aria-hidden="true" />
    </div>
  );
}

const box = (b: HTMLElement) => ({ x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight });

/** The thumb on `b` (none pressed: hidden). */
function place(th: HTMLElement, b: HTMLElement | undefined) {
  if (!b) { th.style.display = "none"; return null; }
  const to = box(b);
  Object.assign(th.style, { display: "", left: `${to.x}px`, top: `${to.y}px`, width: `${to.w}px`, height: `${to.h}px` });
  return to;
}

export function __resetSegForTests(): void { segAt.clear(); }
