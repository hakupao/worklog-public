import { useLayoutEffect, useRef, type DependencyList, type RefObject } from "react";
import { copyCanvases, fadeGhost, placeGhosts, type GhostAt } from "./ghost";
import { degrade } from "./perf";
import { d, DUR, EASE, reduced } from "./tokens";

/* FLIP for lists (§8). Imports only motion/*: the phone bundle reaches it through the toast stack (no led/ there). */

type Snap = { parent: HTMLElement; next: Node | null; x: number; y: number; w: number; h: number };
type Opts = { rows?: (c: HTMLElement) => Iterable<Element>; ghost?: boolean };

/** More removed rows than this (or more than half the list) is a wholesale replacement: no ghosts at all. */
const GHOST_MAX = 12;
/** Each row's glide in flight: a change within it starts the next glide from where the row is seen, not from its
 *  layout box (interruptible FLIP). */
const gliding = new WeakMap<Element, Animation>();

const rowsOf = (c: HTMLElement, o: Opts) =>
  [...(o.rows ? o.rows(c) : c.children)].filter((e): e is HTMLElement => e instanceof HTMLElement && !e.hasAttribute("data-ghost"));

/** Every row's layout box relative to the container. Rows still gliding are read with their transform first, then
 *  their glide is cancelled and the plain box read (two layouts in all): the difference is where the glide had the row
 *  (`lag`), to add to the box it glided from. */
function measure(c: HTMLElement, o: Opts) {
  const cr = c.getBoundingClientRect(), els = rowsOf(c, o);
  const moving = els.filter((el) => gliding.has(el)), withT = moving.map((el) => el.getBoundingClientRect());
  for (const el of moving) { gliding.get(el)!.cancel(); gliding.delete(el); }
  const rows = new Map(els.map((el) => {
    const r = el.getBoundingClientRect();
    return [el, { parent: el.parentElement!, next: el.nextSibling, x: r.left - cr.left, y: r.top - cr.top, w: r.width, h: r.height } as Snap];
  }));
  const lag = new Map(moving.map((el, i) => {
    const n = rows.get(el)!;
    return [el, { x: withT[i].left - cr.left - n.x, y: withT[i].top - cr.top - n.y }];
  }));
  return { cr, rows, lag };
}

/** After each commit that changes `deps`, rows that moved glide from where they were seen (DUR.base, EASE.out) and rows
 *  that left fade as ghosts in place (DUR.quick, their box kept). No ghosts: `ghost: false` (the toasts have their own
 *  exit), degrade() ≥ 3, a wholesale change (more than GHOST_MAX or half the rows removed), or a row that was off
 *  screen. Positions are kept relative to the container, so a scroll between commits is no move; a container that
 *  changed width re-flowed, so no move either (a glide in flight goes on from where its row is seen) — and a resize between commits re-measures (ResizeObserver), so the next
 *  change compares against the new layout. FLIP sets no swap intent: a new row's boards take whatever intent is in
 *  flight themselves. Under reduced motion it does nothing. `rows`: the elements to track (default: the children). */
export function useLayoutFlip(ref: RefObject<HTMLElement | null>, deps: DependencyList, opts: Opts = {}): void {
  const snap = useRef<{ w: number; rows: Map<HTMLElement, Snap> } | null>(null);
  const optsRef = useRef(opts);
  optsRef.current = opts;

  // a resize between commits: re-measure (rows still gliding keep their entry — their target is already stored). The
  // container is observed once it exists (it may mount after a loading branch) and again if it is replaced.
  const observed = useRef<{ el: HTMLElement; ro: ResizeObserver } | null>(null);
  useLayoutEffect(() => {
    const c = ref.current;
    if (observed.current?.el === c) return;
    observed.current?.ro.disconnect();
    observed.current = null;
    if (!c || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(() => {
      if (!snap.current || reduced()) return;
      const cr = c.getBoundingClientRect(), rows = new Map(snap.current.rows);
      for (const el of rowsOf(c, optsRef.current)) {
        if (gliding.has(el)) continue;
        const r = el.getBoundingClientRect();
        rows.set(el, { parent: el.parentElement!, next: el.nextSibling, x: r.left - cr.left, y: r.top - cr.top, w: r.width, h: r.height });
      }
      snap.current = { w: cr.width, rows };
    });
    ro.observe(c);
    observed.current = { el: c, ro };
  });
  useLayoutEffect(() => () => { observed.current?.ro.disconnect(); observed.current = null; }, []);

  useLayoutEffect(() => {
    const c = ref.current;
    if (!c || reduced()) { snap.current = null; return; }
    const { cr, rows, lag } = measure(c, opts);
    const before = snap.current;
    snap.current = { w: cr.width, rows };
    if (!before || typeof c.animate !== "function") return;
    const glide = (el: HTMLElement, dx: number, dy: number) => {
      const a = el.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }], { duration: d(DUR.base), easing: EASE.out });
      gliding.set(el, a);
      a.finished.then(() => { if (gliding.get(el) === a) gliding.delete(el); }, () => {});
    };
    const judged = new Set<HTMLElement>();
    if (Math.abs(before.w - cr.width) < 1) {
      for (const [el, n] of rows) {
        const o = before.rows.get(el), l = lag.get(el);
        if (!o) continue;
        judged.add(el);
        // from where it was seen: its last box (the old glide's target) plus that glide's remaining offset
        const dx = o.x + (l?.x ?? 0) - n.x, dy = o.y + (l?.y ?? 0) - n.y;
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
        glide(el, dx, dy);
      }
    }
    // a glide cut short by the measure with no new move for its row (the width changed): it goes on from where the row
    // is seen instead of snapping
    for (const [el, l] of lag) if (!judged.has(el) && (Math.abs(l.x) >= 0.5 || Math.abs(l.y) >= 0.5)) glide(el, l.x, l.y);
    if (opts.ghost === false || degrade() >= 3) return;
    const gone = [...before.rows].filter(([el, o]) => !rows.has(el) && !el.isConnected && o.parent.isConnected);
    // the half rule is for bulk changes only: the last row of a short list (今日安排's last item) still fades
    if (gone.length > GHOST_MAX || (gone.length > 2 && gone.length > before.rows.size / 2)) return;
    const vh = window.innerHeight, out: GhostAt[] = [];
    for (const [el, o] of gone) {
      const r = { left: cr.left + o.x, top: cr.top + o.y, width: o.w, height: o.h };
      if (r.top + r.height <= 0 || r.top >= vh) continue;            // off screen: nobody would see it fade
      const g = el.cloneNode(true) as HTMLElement;
      copyCanvases(el, g);
      out.push({ g, parent: o.parent, next: o.next, r });
    }
    placeGhosts(out);
    for (const { g } of out) fadeGhost(g);
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps -- the caller names what reorders the list
}
