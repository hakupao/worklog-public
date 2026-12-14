import { Children, isValidElement, useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { FOCUSABLE_SELECTOR, trapTabFocus } from "../lib/focusTrap";
import { isComposingEvent } from "../lib/ime";
import { ghostAt } from "../motion/ghost";
import { DUR } from "../motion/tokens";
import { useWorld } from "../world/store";
import { isTopLayer, pushLayer } from "./ov/layers";
import { exitMs, usePresence } from "./ov/presence";

/** The side drawer, B grammar「板上开窗」(overlays spec §2): flush right, full height, square, opaque, a 1px rule on
 *  its inner edge; M3 motion keyed on [data-ov] (slide in, 表 fade-drift / 里 power-off out). The aside stays mounted
 *  (one element for the page's life, as before); data-ov is absent at rest so a never-opened drawer plays no exit
 *  frames on first paint. While open it is on the layer stack: a Window opened above it (a confirm) answers Esc first.
 *  Esc and the scrim close it; Tab stays inside; on close focus returns to `returnTo()` as it was at open time
 *  (or to what had focus before). Open state for styles and scripts: [data-ov=enter|open] (no class flag). */
export function Drawer({ open, onClose, label, returnTo, fallback, children }: {
  open: boolean; onClose: () => void; label: string; returnTo?: () => HTMLElement | null;
  /** Where focus goes when the row it came from is gone (hidden, deleted): a stable container of the page. */
  fallback?: () => HTMLElement | null; children: ReactNode;
}) {
  const { mounted, state } = usePresence(open, exitMs(useWorld()));
  // The exit plays on the content it closed with: callers drop their child as they close (TimelinePage clears ?s=), so
  // the last non-empty children are kept and rendered (inert) until the exit ends — or not at all under reduced motion.
  const last = useRef<ReactNode>(null);
  if (open && Children.count(Children.toArray(children)) > 0) last.current = children;
  if (!mounted) last.current = null;
  const ref = useRef<HTMLElement>(null), before = useRef<HTMLElement | null>(null), target = useRef<HTMLElement | null>(null);
  const content = open ? children : mounted ? last.current : null;
  const back = useRef(returnTo), closeRef = useRef(onClose), fall = useRef(fallback);
  back.current = returnTo;
  fall.current = fallback;
  closeRef.current = onClose;
  // A passive effect, not a layout one: React restores the pre-commit focus (the panel) at the end of the
  // commit, which would undo a focus return made in a layout cleanup.
  useEffect(() => {
    if (!open) return;
    const el = ref.current!, active = document.activeElement;
    // where focus goes back to: what had it before — never the panel itself (a re-open while it has focus)
    // (<body> is not a place to return to: focusing it does nothing, so focus would stay on the closed panel)
    if (!(active instanceof HTMLElement && el.contains(active))) before.current = active instanceof HTMLElement && active !== document.body ? active : null;
    // asked now, while the caller still knows what was opened (by close time its state has moved on)
    target.current = back.current?.() ?? null;
    // focus now, not in the next frame: a close that lands before that frame would otherwise get its
    // returned focus stolen back by the panel
    const pop = pushLayer(el);
    el.focus({ preventScroll: true });
    return () => {
      pop();
      const to = target.current?.isConnected ? target.current : before.current?.isConnected ? before.current : fall.current?.() ?? null;
      if (to?.isConnected) to.focus({ preventScroll: true });
    };
  }, [open]);
  // Focus can fall out of the panel to <body> (a control it was on is removed). Esc and Tab must still work
  // then: Esc closes, Tab goes back into the panel instead of to the page behind the scrim — but only while the
  // drawer is the top layer: with a Window above it, that Window's own fallback answers (one Esc, one close).
  useEffect(() => {
    if (!open) return;
    const el = ref.current!;
    const onKey = (e: KeyboardEvent) => {
      const a = document.activeElement;
      // only when focus has fallen to <body>: focus inside the panel is its own handler's, and focus in another
      // floating layer (the dock's 补记 panel) is that layer's
      if ((a && a !== document.body) || !isTopLayer(el)) return;
      if (e.key === "Escape" && !e.isComposing) closeRef.current();
      else if (e.key === "Tab") { e.preventDefault(); el.focus({ preventScroll: true }); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  return createPortal(
    <>
      {mounted && <div className="ov-scrim" data-ov={state} onClick={open ? onClose : undefined} aria-hidden="true" />}
      <aside ref={ref} className="ov-drawer" data-ov={mounted ? state : undefined} role="dialog" aria-modal="true"
        aria-label={label} aria-hidden={open ? undefined : true} tabIndex={-1} inert={!open}
        onKeyDown={(e) => {
          if (isComposingEvent(e, false)) return;            // an Esc that cancels an IME composition is not "close"
          if (e.key === "Escape") { e.stopPropagation(); onClose(); return; }
          // The panel itself has focus right after opening, and it is not in the trap's list (tabindex -1):
          // Shift+Tab from it would walk back to the page behind the scrim. Send it to the last / first control.
          if (e.key === "Tab" && document.activeElement === ref.current) {
            const els = ref.current!.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
            e.preventDefault();                                  // nothing to go to: stay on the panel, never behind it
            if (els.length) (e.shiftKey ? els[els.length - 1] : els[0]).focus();
            return;
          }
          trapTabFocus(e, ref.current);
        }}>
        {content !== null && <Body key={bodyKey(content)} shell={ref}>{content}</Body>}
      </aside>
    </>,
    document.body,
  );
}

/** What the content is about: the keys of its elements (callers key each drawer body by its row). */
const bodyKey = (c: ReactNode) => Children.toArray(c).map((e) => (isValidElement(e) ? String(e.key) : "")).join("|");

/** The drawer's content for one row (motion §9). Opened on another row while open, the aside stays and only this is
 *  replaced: the old content leaves a copy fading out over quick in its place (taken in this cleanup, which runs while
 *  the old nodes are still laid out), and the new one's boards come in with their own short entrance. A close is not a
 *  swap: the content stays through the exit and is removed after it (data-ov is exit or gone then). Nor is the whole
 *  drawer going with its page (a dock page change while open): React detaches the aside's ref before this cleanup
 *  runs on a subtree's removal, so `shell.current` is null then and nothing is copied (test/ov/drawer-unmount pins the
 *  order: read the ref here, at cleanup, never a copy taken earlier). */
function Body({ shell, children }: { shell: RefObject<HTMLElement | null>; children: ReactNode }) {
  useLayoutEffect(() => () => {
    const a = shell.current;
    if (a?.dataset.ov !== "open" && a?.dataset.ov !== "enter") return;
    for (const el of [...a.children]) if (!el.hasAttribute("data-ghost")) ghostAt(el, DUR.quick);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, on removal
  return <>{children}</>;
}
