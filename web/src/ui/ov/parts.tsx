import { createContext, useContext, type ReactNode, type Ref } from "react";
import { t } from "../../i18n/t";
import { useWorld } from "../../world/store";
import { useV2 } from "../context";

/* The B grammar's inner parts (head, ruled rows, figure strip, action bar), shared by Window, the drawers and the
   phone sheets. LED vs ink: the lit roles (kicker, title, key figures, row labels, action labels — Global Constraints)
   are LED only in 里 AND on the desktop shell. "Desktop shell" = an OvLedContext renderer is present: V2App provides
   it via OvLedProvider (ui/ov/led.tsx, the one file here that imports ui/Led); MobileApp never does. So this file
   never reaches the LED pipeline and the phone bundle stays canvas-free (D6, test/m/boundary.test.ts) — a static or
   dynamic import of Led here would pull it into the phone graph. Body text and user input are always ink. */

export type OvLit = "kicker" | "title" | "fig" | "label" | "btn";
/** An action cell's kind: on a canvas the CSS colour of .p / .danger never reaches the dots, so the LED takes it here. */
export type OvTone = "plain" | "primary" | "danger";
/** `wrap`: a data-length title shown whole — multi-line LED (LedLines) instead of one clipped board. `still`: no
 *  swap animation on a text change (a tooltip line re-set on every hover). `ink`: 表 — the plain text, changed with
 *  the language ripple's ink swap (§6; the renderer owns ink/, which this file must not reach). */
export type OvLedRender = (p: { text: string; role: OvLit; wrap?: boolean; tone?: OvTone; still?: boolean; ink?: boolean }) => ReactNode;
export const OvLedContext = createContext<OvLedRender | null>(null);

/** One lit string: LED on 里 desktop, the renderer's ink swap on 表 desktop, its own text on the phone (no renderer).
 *  Exported for an editable title's resting text. */
export function Lit({ text, role, wrap, tone, still }: { text: string; role: OvLit; wrap?: boolean; tone?: OvTone; still?: boolean }) {
  const led = useContext(OvLedContext), world = useWorld();
  return <>{led ? led({ text, role, wrap, tone, still, ink: world !== "ura" }) : text}</>;
}

/** `edit` replaces the lit title with an editor (an InlineEdit whose display is `<WrapTitle>`): the drawers whose title
 *  is the record's own editable text. `wrap`: the title is data of any length and is shown whole at rest — 表 type
 *  wraps, 里 LED breaks into lines (the drawers; a window's short title keeps the one-line clip). */
export function OvHead({ kicker, title, edit, wrap = false, onClose, closeDisabled = false }: {
  kicker?: string; title?: string; edit?: ReactNode; wrap?: boolean; onClose?: () => void; closeDisabled?: boolean;
}) {
  const { lang } = useV2(), esc = t(lang, "ov.esc");
  return (
    <div className="ov-hd">
      <div className="ov-hd-l">
        {kicker && <span className="k"><Lit text={kicker} role="kicker" /></span>}
        {edit ? <span className={`ttl edit${wrap ? " wrap" : ""}`}>{edit}</span>
          : title && <span className={`ttl${wrap ? " wrap" : ""}`}>{wrap ? <WrapTitle text={title} /> : <Lit text={title} role="title" />}</span>}
      </div>
      {onClose ? <button type="button" className="ov-esc" disabled={closeDisabled} onClick={onClose}>{esc}</button> : <span className="ov-esc">{esc}</span>}
    </div>
  );
}

/** A title shown whole (OvHead `wrap`), with the full text as a tooltip too. */
export function WrapTitle({ text }: { text: string }) {
  return <span className="wt" title={text}><Lit text={text} role="title" wrap /></span>;
}

export function OvRows({ children }: { children: ReactNode }) {
  return <div className="ov-rows">{children}</div>;
}

/** A ruled label / value row; `focus` draws the inset focus bar (the field being edited). */
export function OvRow({ label, children, focus = false }: { label: string; children: ReactNode; focus?: boolean }) {
  return (
    <div className={`ov-row${focus ? " focus" : ""}`}>
      <span className="lb"><Lit text={label} role="label" /></span>
      <div className="v">{children}</div>
    </div>
  );
}

export function FigStrip({ figs }: { figs: { value: string; label: string }[] }) {
  return (
    <div className="ov-figs">
      {figs.map((f, i) => (
        <div key={`${i}-${f.label}`} className="fg"><b><Lit text={f.value} role="fig" /></b><span>{f.label}</span></div>
      ))}
    </div>
  );
}

export function ActionBar({ children }: { children: ReactNode }) {
  return <div className="ov-bar">{children}</div>;
}

/** One equal cell of the action bar. `hint` is a keyboard hint (⌘↵), always ink, and not part of the name. */
export function OvBtn({ kind = "plain", onClick, disabled, hint, children, ref }: {
  kind?: "plain" | "primary" | "danger"; onClick: () => void; disabled?: boolean; hint?: string; children: string;
  /** for focus moves (a confirm step focusing 取消) */
  ref?: Ref<HTMLButtonElement>;
}) {
  const cls = kind === "primary" ? " p" : kind === "danger" ? " danger" : "";
  return (
    <button ref={ref} type="button" className={`ov-btn${cls}`} onClick={onClick} disabled={disabled}>
      <Lit text={children} role="btn" tone={kind} />{hint && <span className="hint" aria-hidden="true">{hint}</span>}
    </button>
  );
}
