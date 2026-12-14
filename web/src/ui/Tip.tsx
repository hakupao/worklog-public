import { Children, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { d, DUR } from "../motion/tokens";
import { Lit } from "./ov/parts";

export interface TipState { x: number; y: number; body: ReactNode }
const W = 372, GAP = 18, EST_H = 150;

/** A child list that is plain text only (`{a} · {b}`), joined; null when anything else is in it. */
function textOf(n: ReactNode): string | null {
  let out = "";
  for (const c of Children.toArray(n)) {
    if (typeof c === "string" || typeof c === "number") out += String(c);
    else return null;
  }
  return out;
}

/** The tip's kicker line (`.m`, the mockup's `.k`: when · where · how long) — LED on 里 desktop (spec §2.6) through Lit
 *  (`still`: re-set per hover, no swap animation); its own text in 表 and on the phone. Children must be plain text
 *  (`{a} · {b}`); anything else stays type. Every tip body writes its kicker line with this, never a bare `.m`. */
export function TipK({ children }: { children?: ReactNode }) {
  const text = textOf(children);
  // wrap: the tip is 372px wide and a session's line (date · time · host · minutes · cost) is wider in LED dots
  return <div className="m">{text === null ? children : <Lit text={text} role="kicker" wrap still />}</div>;
}

/** The one B-grammar tooltip (spec §2.6): a small opaque window, no glass. It stays one persistent element (a
 *  tooltip remounted on every hover would restart its fade). Content is visual; the same text is in the page for
 *  screen readers (.v2-sr). */
export function Tip({ tip }: { tip: TipState | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef<TipState | null>(null);
  if (tip) last.current = tip;
  // T1: `sl` (slide left / top) only while the tip is already showing — or still fading out from the row just left —
  // so a first show never slides in
  const off = useRef(-Infinity), was = useRef(false);
  const slide = !!tip && (was.current || performance.now() - off.current < d(DUR.tap));
  if (was.current && !tip) off.current = performance.now();
  was.current = !!tip;
  const shown = tip ?? last.current; // while fading out, keep the last position and content
  let left = 0, top = 0;
  if (shown) {
    left = shown.x + GAP + W + 8 > window.innerWidth ? shown.x - W - GAP : shown.x + GAP;
    top = shown.y + GAP + EST_H > window.innerHeight - 90 ? shown.y - EST_H - 14 : shown.y + GAP;
  }
  return createPortal(
    <div ref={ref} className={`ov-tip ov-tip-host${tip ? " on" : ""}${slide ? " sl" : ""}`} data-lang-fade role="tooltip" aria-hidden={tip ? undefined : true}
      style={{ left: `${Math.round(left)}px`, top: `${Math.round(Math.max(8, top))}px` }}>
      {shown?.body}
    </div>,
    document.body,
  );
}
