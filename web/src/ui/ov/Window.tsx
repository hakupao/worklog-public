import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { FOCUSABLE_SELECTOR, trapTabFocus } from "../../lib/focusTrap";
import { isComposingEvent } from "../../lib/ime";
import { useWorld } from "../../world/store";
import { isTopLayer, layersAbove, pushLayer } from "./layers";
import { OvHead } from "./parts";
import { exitMs, usePresence } from "./presence";

export interface WindowProps {
  open: boolean; onClose: () => void; label: string;
  /** "alertdialog" for a confirm / ask (default "dialog") */
  role?: "dialog" | "alertdialog";
  id?: string;                                 // for an opener's aria-controls
  describedBy?: string;                        // aria-describedby: the confirm's consequence sentence
  /** the head's [ESC] cell disabled (a busy confirm: nothing closes it until the work ends) */
  closeDisabled?: boolean;
  className?: string;                          // extra classes on .ov-win (the surface's own hooks: .v2-note, .cmp-ask)
  kicker?: string; title?: string;            // OvHead content; title LED on 里 desktop
  scrim?: boolean;                             // default true (ignored when modal is false: a non-modal window has none)
  /** default true. false = a non-modal floating panel (the dock's 补记): no aria-modal, no scrim, the page behind
   *  stays clickable; Tab still cycles inside, Esc closes only while focus is inside it. */
  modal?: boolean;
  /** pointerdown outside the window and outside every layer opened above it */
  onOutside?: () => void;
  anchor?: DOMRect | null;                     // null = centred; else placed under the anchor, flipped to fit
  width?: number;                              // px, default 440
  initialFocus?: () => HTMLElement | null;
  actions?: ReactNode;                         // an <ActionBar>
  children: ReactNode;
}

const GAP = 4, EDGE = 8;

/** The B floating window (dialog / confirm / non-modal panel; spec C3). Portalled to <body> inside one fixed `.ov-layer`
 *  (z = --z-window) that holds its own scrim, so a window opened over a drawer covers the drawer too, and a transformed
 *  ancestor never clips it; windows stack in open order. While it is open it is on the layer stack: Esc closes only the
 *  top one. On close it leaves the stack and returns focus at once (not at unmount): the exit frames are inert. */
export function Window({ open, onClose, label, role = "dialog", id, describedBy, closeDisabled = false, className, kicker, title, scrim = true, modal = true, onOutside, anchor = null, width = 440, initialFocus, actions, children }: WindowProps) {
  const world = useWorld();
  const { mounted, state } = usePresence(open, exitMs(world));
  const ref = useRef<HTMLDivElement>(null), before = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose), initRef = useRef(initialFocus), outRef = useRef(onOutside);
  closeRef.current = onClose;
  initRef.current = initialFocus;
  outRef.current = onOutside;
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Passive, as in ui/Drawer: React restores the pre-commit focus at the end of the commit, which would undo a focus
  // return made in a layout cleanup.
  useEffect(() => {
    if (!open) return;
    const el = ref.current!, active = document.activeElement;
    // where focus goes back to: what had it before — never <body> (focusing it does nothing) nor the window itself
    if (!(active instanceof HTMLElement && el.contains(active))) before.current = active instanceof HTMLElement && active !== document.body ? active : null;
    const pop = pushLayer(el);
    (initRef.current?.() ?? el).focus({ preventScroll: true });
    return () => {
      pop();
      // only when focus is still ours (inside, or fallen to <body>): a user who clicked elsewhere keeps that focus
      const a = document.activeElement;
      if ((!a || a === document.body || el.contains(a)) && before.current?.isConnected) before.current.focus({ preventScroll: true });
    };
  }, [open]);
  // Modal only: focus can fall out of the window to <body> (the control it was on is removed); Esc and Tab must still
  // work, for the top window only (focus in another layer is that layer's). A non-modal window answers Esc only from
  // inside — focus on the page is the page's.
  useEffect(() => {
    if (!open || !modal) return;
    const el = ref.current!;
    const onKey = (e: KeyboardEvent) => {
      const a = document.activeElement;
      if ((a && a !== document.body) || !isTopLayer(el)) return;
      if (e.key === "Escape" && !e.isComposing) closeRef.current();
      else if (e.key === "Tab") { e.preventDefault(); el.focus({ preventScroll: true }); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, modal]);
  // outside = not in this window and not in any layer opened above it (a listbox / confirm over it)
  const hasOutside = !!onOutside;
  useEffect(() => {
    if (!open || !hasOutside) return;
    const el = ref.current!;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (!t || el.contains(t) || layersAbove(el).some((l) => l.contains(t))) return;
      outRef.current?.();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open, hasOutside]);
  // Anchored: under the anchor, flipped above when it would leave the viewport, else clamped into it; sides clamped by
  // the measured width. Before paint, and again on viewport resize / scroll and on content size changes (the dock's
  // 补记 panel must stay in view while the dock auto-hides and its content grows).
  const ax = anchor?.left, ay = anchor?.top, ab = anchor?.bottom;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!mounted || !el || ax == null || ay == null || ab == null) { setPos(null); return; }
    const place = () => {
      const h = el.offsetHeight, w = el.offsetWidth || width, vw = window.innerWidth, vh = window.innerHeight;
      let top = ab + GAP;
      // flipped above only where that fits; either way kept inside (an anchor below the viewport flips off screen too)
      if (top + h > vh - EDGE) top = ay - GAP - h >= EDGE ? Math.min(ay - GAP - h, vh - h - EDGE) : Math.max(EDGE, Math.min(top, vh - h - EDGE));
      const left = Math.max(EDGE, Math.min(ax, vw - w - EDGE));
      setPos((p) => (p && p.left === left && p.top === top ? p : { left, top }));
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(place) : null;
    ro?.observe(el);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); ro?.disconnect(); };
  }, [mounted, ax, ay, ab, width]);

  if (!mounted) return null;
  const exiting = state === "exit";
  return createPortal(
    <div className="ov-layer" data-ov={state}>
      {modal && scrim && <div className="ov-scrim" data-ov={state} onClick={exiting ? undefined : onClose} aria-hidden="true" />}
      <div ref={ref} id={id} className={className ? `ov-win ${className}` : "ov-win"} role={role} aria-modal={modal ? "true" : undefined} aria-label={label} aria-describedby={describedBy} tabIndex={-1} data-ov={state}
        data-at={anchor ? "anchor" : "center"} inert={exiting} style={{ width, ...(anchor && pos ? pos : null) }}
        onKeyDown={(e) => {
          if (isComposingEvent(e, false)) return;            // an Esc that cancels an IME composition is not "close"
          if (e.key === "Escape") {
            e.stopPropagation();                                 // never reaches a drawer this window sits in (React tree)
            // a non-modal panel answers Esc from inside whatever sits above it (a drawer pushed after it); a popover inside it
            // already stopped its own Esc
            if (!modal || isTopLayer(ref.current!)) onClose();
            return;
          }
          // The window itself has focus right after opening and is not in the trap's list (tabindex -1): send Tab
          // to the first / last control instead of the page behind the scrim.
          if (e.key === "Tab" && document.activeElement === ref.current) {
            const els = ref.current!.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
            e.preventDefault();
            if (els.length) (e.shiftKey ? els[els.length - 1] : els[0]).focus();
            return;
          }
          trapTabFocus(e, ref.current);
        }}>
        {(kicker || title) && <OvHead kicker={kicker} title={title} onClose={onClose} closeDisabled={closeDisabled} />}
        <div className="ov-body">{children}</div>
        {actions}
      </div>
    </div>,
    document.body,
  );
}
