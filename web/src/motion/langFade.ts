import { copyCanvases, placeGhosts } from "./ghost";
import { langHold, langHolding } from "./langHold";
import { degrade } from "./perf";
import { offScreen, rippleMs } from "./ripple";
import { d, DUR, EASE, reduced, SETTLE } from "./tokens";

/* DL (motion r2a 设计 §7.1), layered on L3: the text L3 leaves to switch at once — plain DOM ([data-lang-fade]
   containers), canvases, ECharts boxes — fades with the ripple instead. The new text is committed at once, so the old
   picture is kept as a ghost in place and the live element is held at opacity 0; at its ripple time the ghost fades
   out over `tap` and the element fades in over `quick` (1 → 0 → 1). The UI wave is timed from the switch (k = 1); the
   data wave (the refetched text) is parked with the L3 hold and starts when it ends (k = 0.5). Imports only motion/*:
   the phone bundle may reach it. */

/** One element waiting to fade: `due` = when the fade may start (Infinity: parked on the hold), `drawn` = the new
 *  picture is in (a DL2 redraw waits for the pixel font, 设计 §7.2). */
type Fade = { ghost: HTMLElement; hold: Animation; due: number; drawn: boolean; timer: number; cap: number };
const live = new Map<HTMLElement, Fade>();   // a Map, not a WeakMap: the test reset ends every fade (each ends itself by its cap)
let used = new WeakMap<Element, { ui: number; data: number }>();
let round = 0, at = 0;

/** setLang: a new round; every on-screen [data-lang-fade] container (outermost only) fades at its ripple time, once the
 *  switch has committed its new text (React commits a frame or two later: watched, not assumed). One whose text has
 *  not changed `min` after the switch is let go without a fade (its ghost shows the same text). */
export function langFadeBegin(): void {
  if (reduced()) return;
  round++; at = performance.now();
  for (const el of document.querySelectorAll<HTMLElement>("[data-lang-fade]")) {
    if (el.parentElement?.closest("[data-lang-fade]") || offScreen(el)) continue;
    const before = el.textContent, mine = round;
    const f = start(el, at + rippleMs(el, 1));
    if (!f) continue;
    const mo = new MutationObserver(() => {
      if (el.textContent === before) return;
      mo.disconnect(); clearTimeout(idle);
      if (live.get(el) === f) drawn(el, f);
    });
    mo.observe(el, { childList: true, characterData: true, subtree: true });
    // only this round's check: a newer round that took the same fade has its own observer and idle check
    const idle = window.setTimeout(() => { mo.disconnect(); if (round === mine && live.get(el) === f && !f.drawn) drop(el, f); }, d(SETTLE.min));
  }
}

/** A canvas or chart box about to redraw: inside a round, its old picture fades with the ripple. `data`: the redraw
 *  carries refetched data (the data wave, once per round); false: the UI wave (once per round, only right after the
 *  switch); undefined: the UI wave first, the data wave after. Returns the callback to call once the new picture is
 *  drawn, or null when this redraw takes no fade (no round, reduced motion, degrade() ≥ 2, off screen). */
export function langFadeAt(el: HTMLElement, data?: boolean): (() => void) | null {
  if (!round || reduced() || degrade() >= 2) return null;
  const u = used.get(el) ?? { ui: 0, data: 0 }, now = performance.now();
  used.set(el, u);
  const wave = data ?? u.ui === round;
  if (wave) {
    if (u.data === round || !(langHolding() || now - at < d(SETTLE.cap))) return null;
    u.data = round;
  } else {
    if (u.ui === round || now - at >= d(SETTLE.min)) return null;
    u.ui = round;
  }
  if (offScreen(el)) return null;
  const f = start(el, wave ? (langHolding() ? Infinity : now + rippleMs(el, 0.5)) : at + rippleMs(el, 1));
  if (!f) return null;
  if (f.due === Infinity) langHold(f, (flush) => { if (live.get(el) !== f) return; f.due = performance.now() + (flush ? 0 : rippleMs(el, 0.5)); arm(el, f); });
  return () => { if (live.get(el) === f) drawn(el, f); };
}

/** Tests: no round, every live fade ended and its ghost gone. */
export function __resetLangFadeForTests(): void {
  for (const [el, f] of [...live]) drop(el, f);
  used = new WeakMap();
  round = 0; at = 0;
}

/** Ghosts `el`'s current picture and holds `el` hidden; an element already waiting keeps its ghost (the oldest
 *  picture, still the one on screen) and takes the new due time. */
function start(el: HTMLElement, due: number): Fade | null {
  const cur = live.get(el);
  if (cur) {
    // the cap counts from the newest round: an older round's cap would reveal before this round's redraw
    cur.due = due; cur.drawn = false; clearTimeout(cur.timer); clearTimeout(cur.cap);
    cur.cap = window.setTimeout(() => reveal(el, cur), d(SETTLE.cap) * 2);
    return cur;
  }
  if (typeof el.animate !== "function" || !el.parentElement) return null;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  let g: HTMLElement;
  if (el instanceof HTMLCanvasElement) {
    if (!el.width || !el.height) return null;
    const c = document.createElement("canvas");
    c.width = el.width; c.height = el.height;
    try { c.getContext("2d")?.drawImage(el, 0, 0); } catch { return null; }
    g = c;
  } else {
    g = el.cloneNode(true) as HTMLElement;
    copyCanvases(el, g);
    g.querySelectorAll<HTMLElement>("*").forEach((n) => { n.style.animation = "none"; });
    g.style.animation = "none";
    for (const n of [g, ...g.querySelectorAll("[aria-live], [role]")]) { n.removeAttribute("aria-live"); n.removeAttribute("role"); }
  }
  g.removeAttribute("data-lang-fade");
  placeGhosts([{ g, parent: el.parentElement, next: el.nextSibling, r: { left: r.left, top: r.top, width: r.width, height: r.height } }]);
  let hold: Animation;
  try { hold = el.animate([{ opacity: 0 }, { opacity: 0 }], { fill: "forwards" }); }   // no duration (0): held at 0 until cancelled
  catch (e) { g.remove(); throw e; }                                   // no ghost left over an element that is not held
  // a fade whose redraw never lands (its component went away mid-wait) still ends; later than the hold's own cap,
  // which scales with speed (设计 §2)
  const f: Fade = { ghost: g, hold, due, drawn: false, timer: 0, cap: window.setTimeout(() => reveal(el, f), d(SETTLE.cap) * 2) };
  live.set(el, f);
  return f;
}

function drawn(el: HTMLElement, f: Fade): void { f.drawn = true; arm(el, f); }
function arm(el: HTMLElement, f: Fade): void {
  clearTimeout(f.timer);
  if (!f.drawn || f.due === Infinity) return;
  f.timer = window.setTimeout(() => reveal(el, f), Math.max(0, f.due - performance.now()));
}

function reveal(el: HTMLElement, f: Fade): void {
  if (live.get(el) !== f) return;
  end(el, f);
  if (!el.isConnected) { f.ghost.remove(); return; }
  f.ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: d(DUR.tap), easing: EASE.in, fill: "forwards" })
    .finished.then(() => f.ghost.remove(), () => f.ghost.remove());
  el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: d(DUR.quick), delay: d(DUR.tap), easing: EASE.out, fill: "backwards" });
}
function drop(el: HTMLElement, f: Fade): void { end(el, f); f.ghost.remove(); }
function end(el: HTMLElement, f: Fade): void {
  live.delete(el); clearTimeout(f.timer); clearTimeout(f.cap); f.hold.cancel();
}
