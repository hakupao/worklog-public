import { useLayoutEffect, useRef, type RefObject } from "react";
import { surface } from "./canvas";
import { latticeOffset } from "./dots";
import { enter } from "../ink/fx";
import { collectCuts, pixelFontsInFlight, pixelFontsLoading } from "../led/fonts";
import { PITCH } from "../led/lattice";
import { canvasGhost } from "../motion/ghost";
import { activeIntent, isOpening } from "../motion/intent";
import { langFadeAt } from "../motion/langFade";
import { pageChanging, pageEntrance } from "../motion/page";
import { degrade } from "../motion/perf";
import { swapIn } from "../motion/swap";
import { rankDelay, reduced } from "../motion/tokens";
import { useTaskBadgesVersion } from "../ui/taskBadges";

/** A page canvas's first draw (§5, §I-5-6). The app opening: 表 rises with the rest of the page (里 has its own
 *  ignition). Inside a page slide: it rides in with the page, nothing of its own. After the slide (its data came
 *  late) or outside any page change: swapIn — dir 0: 表 a 4px rise, 里 a plain fade; under a swap intent its direction — in row order (rankDelay: many
 *  canvases landing with one late answer do not all start at once). Inside an overlay ([data-ov]): nothing, the
 *  overlay has its own entrance. "In the slide" is read now (pageChanging: a new page's canvases draw in a layout
 *  effect, before Shell's page effect opens the window, and that effect may run after any microtask). The opening is
 *  read a microtask later: V2App begins it in its own layout effect, after its children's, in the same commit. */
export function canvasEntrance(el: HTMLElement): void {
  if (el.closest("[data-ov]")) return;
  const riding = pageChanging();
  queueMicrotask(() => {
    const world = document.documentElement.dataset.world === "omote" ? "omote" : "ura";
    if (isOpening()) { if (world === "omote") enter([el]); return; }
    if (riding) return;
    const pe = pageEntrance();
    if (pe && performance.now() <= pe.slideEnd) return;
    // a new row's canvas under a swap intent (§8) comes in from the trigger's direction, like the row's boards
    const dir = activeIntent()?.dir ?? 0;
    rankDelay(el, (ms) => swapIn(el, world, dir, ms, "plain"));
  });
}

/** Redraws a canvas whenever `draw` changes or the canvas is resized; `draw` gets the sized context and geometry.
 *  `own`: a ref the caller made (to observe the same canvas), else one made here. `opts.enter`: the first draw makes
 *  the page entrance (canvasEntrance); only for canvases with no entrance of their own (the stats views have one).
 *  `opts.dataDeps`: the part of `deps` that is data (§8). A redraw whose dataDeps changed (item by item) while a swap
 *  intent is in flight leaves the old picture as a ghost (canvasGhost), once per intent and canvas; never on the first
 *  draw, a resize, a hover / selection repaint (not in dataDeps), without an intent, or at degrade() ≥ 2.
 *  `opts.hoverDeps`: redraw triggers that only repaint a hover (kept out of `deps`). A redraw that only they caused takes
 *  no language fade: it is not the language's wave, and it would claim the round's one fade (N5-fix review LOW-1). */
export function useCanvas(draw: (x: CanvasRenderingContext2D, w: number, h: number, offX: number, offY: number, el: HTMLCanvasElement) => void, deps: unknown[],
  own?: RefObject<HTMLCanvasElement | null>, opts?: { enter?: boolean; dataDeps?: unknown[]; hoverDeps?: unknown[] }) {
  const bv = useTaskBadgesVersion();   // line colours come from the badge registry: redraw when it changes
  const mine = useRef<HTMLCanvasElement>(null), ref = own ?? mine;
  const drawn = useRef(false);
  const lastData = useRef<unknown[] | undefined>(undefined), usedIntent = useRef(0);
  const pendingFade = useRef<(() => void) | null>(null);   // DL2: a fade whose redraw was still waiting on a font
  const lastRest = useRef<unknown[] | null>(null);          // deps + badge version as of the last run: hover-only check
  useLayoutEffect(() => {
    const el = ref.current;
    const rest = [...deps, bv], pr = lastRest.current;
    lastRest.current = rest;
    const hoverOnly = !!pr && pr.length === rest.length && rest.every((v, i) => v === pr[i]);
    if (!el) return;
    const dd = opts?.dataDeps, pd = lastData.current;
    lastData.current = dd;
    const dataChanged = !!(dd && pd && (dd.length !== pd.length || dd.some((v, i) => v !== pd[i])));
    if (drawn.current && dataChanged) {
      const it = activeIntent();
      if (it && it.id !== usedIntent.current && degrade() < 2) { usedIntent.current = it.id; canvasGhost(el, it.dir); }
    }
    // DL (设计 §7.1): inside a language round the old picture fades with the ripple (motion/langFade); a fade left
    // waiting by the previous run (its effect was cleaned up before the font came) is finished by this one
    let faded = (drawn.current && !hoverOnly ? langFadeAt(el, dd ? dataChanged : undefined) : null) ?? pendingFade.current;
    pendingFade.current = null;
    const finish = () => { const f = faded; faded = null; f?.(); };
    let size = "", alive = true, waiting = false;
    // DL2 (设计 §7.2): 里 only (表 does not draw in the pixel font); reduced motion: none of it (§7.3 第 0 条)
    const dl2 = document.documentElement.dataset.world !== "omote" && !reduced();
    /** Draws; false = held for a pixel cut this draw uses that is not in yet (asked for now if nobody had): the draw
     *  runs again once it is in (设计 §7.3). While held: the first draw shows nothing; a redraw with a snapshot (taken
     *  only when some cut was already on its way) puts the old picture back; one under a language fade stays hidden
     *  under the fade's ghost; any other keeps this fallback-face frame. Once every cut is in, no snapshot is taken. */
    const run = (): boolean => {
      const snap = dl2 && drawn.current && !faded && pixelFontsInFlight() ? snapshot(el) : null;
      const s = surface(el); if (!s) return true;
      size = `${s.w}x${s.h}`; const { offX, offY } = latticeOffset(el, PITCH);
      const paint = () => draw(s.ctx, s.w, s.h, offX, offY, el);
      const wait = dl2 ? pixelFontsLoading(collectCuts(paint)) : (paint(), null);
      if (wait) {
        if (!drawn.current) restore(el, null);
        else if (snap) restore(el, snap);
        waiting = true;
        void wait.then(() => { if (!alive) return; waiting = false; if (run()) finish(); });
        return false;
      }
      if (!drawn.current) { drawn.current = true; if (opts?.enter) canvasEntrance(el); }
      return true;
    };
    if (run()) finish();
    const stop = () => { alive = false; if (faded) pendingFade.current = faded; };
    if (typeof ResizeObserver !== "function") return stop;
    // an observer reports the box once on observe: that is the size just drawn, so only a new size redraws (and none
    // while held: the held draw runs at the new size when its cut is in)
    const ro = new ResizeObserver(() => { const r = el.getBoundingClientRect(); if (!waiting && `${r.width}x${r.height}` !== size) run(); });
    ro.observe(el);
    return () => { stop(); ro.disconnect(); };
  }, [...deps, ...(opts?.hoverDeps ?? []), bv]); // eslint-disable-line react-hooks/exhaustive-deps
  return ref;
}

/** DL2: a copy of the canvas's bitmap (null: blank or unreadable), and putting it back after a held draw. */
function snapshot(el: HTMLCanvasElement): HTMLCanvasElement | null {
  if (!el.width || !el.height) return null;
  const c = document.createElement("canvas");
  c.width = el.width; c.height = el.height;
  try { c.getContext("2d")?.drawImage(el, 0, 0); } catch { return null; }
  return c;
}
function restore(el: HTMLCanvasElement, snap: HTMLCanvasElement | null): void {
  const x = el.getContext("2d");
  if (!x) return;
  x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, el.width, el.height);
  // surface() may have resized the canvas since the snapshot: the old picture is stretched to the new box
  if (snap) x.drawImage(snap, 0, 0, el.width, el.height);
  x.restore();
}
