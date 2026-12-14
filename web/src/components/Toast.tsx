import { useEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { t } from "../i18n/t";
import { Lit } from "../ui/ov/parts";
import { exitMs, usePresence } from "../ui/ov/presence";
import { useLayoutFlip } from "../motion/flip";
import { useV2 } from "../ui/context";
import { useWorld } from "../world/store";

// A dependency-free module-level toast store (no provider needed): any module, including
// non-component code, can call `toast.error(...)` / `toast.info(...)`; mount a single
// <ToastHost/> near the root to render whatever is queued.

type ToastKind = "error" | "info";
interface ToastAction {
  label: string;
  onClick: () => void;
}
interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
  action?: ToastAction;
  durationMs: number;
  /** dismissed, playing its exit; the card removes itself when usePresence lets go */
  closing?: boolean;
}

const AUTO_DISMISS_MS = 5000;

let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

/** Marks the toast closing (its exit plays); the card calls remove() once the hold is over. */
function dismiss(id: number): void {
  if (!items.some((x) => x.id === id && !x.closing)) return;
  items = items.map((x) => (x.id === id ? { ...x, closing: true } : x));
  emit();
}
function remove(id: number): void {
  items = items.filter((x) => x.id !== id);
  emit();
}

function push(kind: ToastKind, message: string, action?: ToastAction, durationMs: number = AUTO_DISMISS_MS): void {
  const id = nextId++;
  items = [...items, { id, kind, message, action, durationMs }];
  emit();
  setTimeout(() => dismiss(id), durationMs);
}

/** Test-only: drop whatever toasts a test left up (they otherwise outlive it for their 5 s and leak into the next). */
export function __resetToastsForTests(): void {
  items = [];
  emit();
}

export const toast = {
  // `durationMs` lets an actionable toast (e.g. an undo) stay up longer than the default 5s —
  // long enough to actually read and act on, not just notice.
  error: (message: string, action?: ToastAction, durationMs?: number) => push("error", message, action, durationMs),
  info: (message: string, action?: ToastAction, durationMs?: number) => push("info", message, action, durationMs),
};

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
function getSnapshot(): ToastItem[] {
  return items;
}

/* One B-grammar card: message / action / close cells, a life line that drains over the item's duration. In 里 desktop the
   action and close labels are LED (D7: the message stays proportional type); the phone never gets the LED renderer. */
function ToastCard({ item }: { item: ToastItem }) {
  const { lang } = useV2(), world = useWorld();
  const { mounted, state } = usePresence(!item.closing, exitMs(world));
  useEffect(() => { if (!mounted) remove(item.id); }, [mounted, item.id]);
  const err = item.kind === "error";
  return (
    <div role="status" className={`ov-toast${err ? " err" : ""}`} data-ov={state} data-lang-fade>
      {err && <span className="ic" aria-hidden="true">!</span>}
      <span className="m">{item.message}</span>
      {item.action && (
        <button type="button" className="a" onClick={() => { item.action!.onClick(); dismiss(item.id); }}>
          <Lit text={item.action.label} role="btn" tone={err ? "danger" : "plain"} />
        </button>
      )}
      <button type="button" className="c" aria-label={t(lang, "toast.close")} onClick={() => dismiss(item.id)}>
        <Lit text="✕" role="btn" tone={err ? "danger" : "plain"} />
      </button>
      <i className="life" style={{ animationDuration: `${item.durationMs}ms` }} />
    </div>
  );
}

export function ToastHost() {
  const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  // §8: the stack closes up instead of jumping when one leaves (each card plays its own exit: no ghosts)
  const host = useRef<HTMLDivElement>(null);
  useLayoutFlip(host, [current.map((x) => x.id).join()], { ghost: false });
  // portalled: above every layer (--z-toast), never clipped by a transformed ancestor
  return createPortal(
    <div ref={host} className="toast-host">{current.map((x) => <ToastCard key={x.id} item={x} />)}</div>,
    document.body,
  );
}
