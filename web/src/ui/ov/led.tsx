import { useRef, type ReactNode } from "react";
import { useInkSwap } from "../../ink/useInkSwap";
import { useV2 } from "../context";
import { Led } from "../Led";
import { LedLines } from "../LedLines";
import { OvLedContext, type OvLedRender, type OvTone } from "./parts";

/* The desktop half of the overlay LED switch (parts.tsx header): V2App wraps the app in this, so overlays there
   draw their lit roles on the LED board in 里. The phone shell never imports this file (D6). Sizes: title 12 /
   tier 2, key figures 12 / tier 2, kicker / row labels / action labels 8–10 / tier 1. `fit` sizes each canvas to
   its text (a head or a bar cell must not be claimed by one canvas); the title clips instead, being data-length — or, in
   a drawer (`wrap`), breaks into as many LED lines as it needs, so it is read whole. A `wrap` kicker (the fixed-width
   tip's when · where · cost line) breaks the same way rather than run past the tip's edge. */
/* Action labels by cell kind (Global Constraints 里 colours: primary #ffd08a, danger #ff8a78 — ov.css --ov-p-fg /
   --ov-d-fg); plain keeps Led's amber (undefined = its default). Primary is tier 0 (full dot glow, ov.css adds the halo) so the
   filled cell reads as the one to press (b-family .ura .btn.p). A disabled cell dims through its own opacity. */
const TONE: Record<OvTone, string | undefined> = { plain: undefined, primary: "#ffd08a", danger: "#ff8a78" };
/** 表: a lit role's plain text, swapped with the language ripple like the boards' ink twins (parts.tsx `ink`). */
function InkLit({ text, still }: { text: string; still?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null), { lang } = useV2();
  useInkSwap(ref, text, lang, still);
  return <span ref={ref} />;
}
const render: OvLedRender = ({ text, role, wrap, tone = "plain", still, ink }) =>
  ink ? <InkLit text={text} still={still} />
  : role === "title" ? (wrap ? <LedLines text={text} size={12} tier={2} /> : <Led text={text} size={12} tier={2} clip />)
  : role === "fig" ? <Led text={text} size={12} tier={2} fit />
  : role === "kicker" ? (wrap ? <LedLines text={text} size={8} tier={1} ui still={still} /> : <Led text={text} size={8} tier={1} ui fit still={still} />)
  : <Led text={text} size={10} tier={tone === "primary" ? 0 : 1} ui fit color={TONE[tone]} />;

export function OvLedProvider({ children }: { children: ReactNode }) {
  return <OvLedContext.Provider value={render}>{children}</OvLedContext.Provider>;
}
