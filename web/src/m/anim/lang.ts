import { defaultScheduler, notifyManager, type QueryClient } from "@tanstack/react-query";
import { notPrefs } from "../../api/useApiLang";
import { placeGhosts, type GhostAt } from "../../motion/ghost";
import { offScreen, rippleMs, setOrigin } from "../../motion/ripple";
import { settle, type SettleHandle } from "../../motion/settle";
import { d, DUR, EASE, LIMIT, SETTLE } from "../../motion/tokens";
import { reducedMotion } from "../motion";
import { dropAfter, ghostSpec } from "./ghost";

/** ML2 (设计 §5): a language switch on the phone fades its text in a ripple from the language key. Pure DOM + WAAPI. */

/** The text containers a switch fades, each on its own (its own ripple delay). */
export const FADE_TARGETS = ".m-top>h1,.m-top>.m-bk,.m-tabs-in>a,.m-main .m-stack>:not(.m-grp,.m-scrim,.m-sheet),.m-main .m-grp>*,.m-sheet .ov-hd,.m-sheet-body>*";

const canAnimate = () => !reducedMotion() && typeof HTMLElement.prototype.animate === "function";
/** An error that must not stop the caller (the switch, the theme change): thrown a task later. */
const later = (e: unknown) => { setTimeout(() => { throw e; }); };

/** Every round's animations still running (copies fading out, containers fading in) and its copies: a new round
 *  finishes them first, so a late copy of the old text never paints over the new one (the ripple reaches 600ms). The
 *  copies go at once, not a microtask later: their removal would be the new round's first DOM change. */
const running = new Set<Animation>();
const copies = new Set<HTMLElement>();
const track = (a: Animation) => { running.add(a); const done = () => running.delete(a); a.finished.then(done, done); return a; };
/** Rounds not judged yet (the tests' reset judges them). */
const open = new Set<() => void>();

/** One fade round (设计 §5.2): every on-screen container is covered by a copy of itself and hidden under it, then
 *  `change` runs. In the first DOM change after it (a MutationObserver: after the commit, before the paint) a container
 *  whose text changed fades its copy out (tap) and itself in (quick) after the copy, both after its ripple delay × k;
 *  one whose text did not change (or that left the document) drops its copy at once. Nothing changes within
 *  LIMIT.commit: the copies go. Reads come first, then one batch of copies, then the writes. A throw while hiding
 *  (设计 §5.3) undoes the hiding and still changes, without the fade; a throw while judging drops that one copy. Both
 *  are rethrown a task later. */
export function fadeSwap(k: number, change: () => void): void {
  // 动效 turned off since the switch (a data wave settling later): the change, no copies
  if (!canAnimate()) { change(); return; }
  type Item = { el: HTMLElement; spec: GhostAt; text: string | null; was: string; delay: number };
  const items: Item[] = [];
  const hidden: Item[] = [];
  try {
    // a round not judged yet (waiting for its commit or the cap) still holds its containers at 0: judged first, they
    // come back, and this round covers them too
    for (const j of [...open]) j();
    for (const a of [...running]) a.finish();
    for (const g of copies) g.remove();
    copies.clear();
    for (const el of document.querySelectorAll<HTMLElement>(FADE_TARGETS)) {
      if (el.hasAttribute("data-ghost") || el.style.opacity === "0" || offScreen(el)) continue;
      const spec = ghostSpec(el);
      if (spec) items.push({ el, spec, text: el.textContent, was: el.style.opacity, delay: rippleMs(el, k) });
    }
    for (const it of items) copies.add(it.spec.g);
    placeGhosts(items.map((it) => it.spec));
    for (const it of items) {
      // a fade-in still running on the container (the last wave, a page's entrance) would paint over the inline 0
      it.el.getAnimations?.().forEach((a) => a.finish());
      hidden.push(it);
      it.el.style.opacity = "0";
    }
  } catch (e) {
    for (const it of hidden) it.el.style.opacity = it.was;
    for (const it of items) { it.spec.g.remove(); copies.delete(it.spec.g); }
    later(e);
    change();
    return;
  }
  const root = document.getElementById("root") ?? document.body;
  const judge = () => {
    if (!open.delete(judge)) return;
    mo.disconnect(); clearTimeout(cap);
    for (const it of items) it.el.style.opacity = it.was;
    for (const { el, spec: { g }, text, delay } of items) {
      if (!el.isConnected || el.textContent === text) { g.remove(); copies.delete(g); continue; }
      try {
        const out = track(g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: d(DUR.tap), delay, easing: EASE.out, fill: "both" }));
        dropAfter(out, g);
        out.finished.then(() => copies.delete(g), () => copies.delete(g));
        track(el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: d(DUR.quick), delay: delay + d(DUR.tap), easing: EASE.out, fill: "backwards" }));
      } catch (e) {
        g.remove(); copies.delete(g);
        later(e);
      }
    }
  };
  const mo = new MutationObserver(judge);
  mo.observe(root, { subtree: true, childList: true, characterData: true });
  const cap = setTimeout(judge, LIMIT.commit);
  open.add(judge);
  change();
}

/** When the language key was last taken: the shell's lang effect must follow within LIMIT.commit (设计 §5.4). */
let pendingAt = -Infinity;

/** The language key (TopBar via the shell's setLang): the ripple's centre is the key, then the UI wave. False = not
 *  taken (reduced motion, no WAAPI): the shell switches at once. */
export function langSwitch(origin: Element | null | undefined, change: () => void): boolean {
  if (!canAnimate()) return false;
  const r = origin?.getBoundingClientRect();
  setOrigin(r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null);
  pendingAt = performance.now();
  // a tap while the last switch's data is still held: that data goes in now (this tap's prefs change would queue
  // behind it and the key would seem dead), covered by this tap's own fade
  langHoldRelease();
  fadeSwap(1, change);
  return true;
}

/** The data wave's hold (设计 §5.4): from the switch until settle("lang") says the refetch has landed, react-query's
 *  notifications to components are queued, so no new-language answer renders on its own; then one fade round lets
 *  them all through in one commit. notifyManager is react-query's global: every way out restores its scheduler
 *  (settled, another tap, hashchange, the theme key, the shell unmounting, the cap).
 *  L5 (设计 §5.5, accepted): a re-render inside one page while held (a sheet opening), or the shell re-rendering
 *  (the system theme changing under 跟随系统, which does not pass setTheme), shows that page's new text early,
 *  without the fade: useQuery reads the observer's current result on any render. */
let held: { queue: (() => void)[]; h: SettleHandle; off: () => void } | null = null;

/** The shell's lang layout effect, before useApiLang's refetch goes out: opens the hold if the language key asked
 *  for it within LIMIT.commit (not on the first load, nor for prefs changed elsewhere). */
export function langHoldOpen(qc: QueryClient): void {
  const asked = performance.now() - pendingAt <= LIMIT.commit;
  pendingAt = -Infinity;
  if (!asked) return;
  langHoldRelease();                       // a switch before the last wave ended: that wave goes now
  const queue: (() => void)[] = [];
  notifyManager.setScheduler((cb) => { queue.push(cb); });
  // what settle("lang") counts is the shell's fetching source (MobileApp: notPrefs), left alone here so an intent's
  // settle meanwhile still counts its own scope. minMs: the UI wave (tap + quick) is over before the data wave starts
  const h = settle({ scope: "lang", minMs: DUR.tap + DUR.quick, capMs: SETTLE.cap });
  // an answer can start and end between two frames: arm on the fetch itself, not only on the poll
  const off = qc.getQueryCache().subscribe((e) => { if (e.type === "updated" && e.action.type === "fetch" && notPrefs(e.query)) h.arm(); });
  const round = { queue, h, off };
  held = round;
  // a page change while held would render the new answers at once, outside the wave: the wave goes first
  window.addEventListener("hashchange", langHoldFlush);
  void h.done.then(() => {
    if (held !== round) return;
    try { fadeSwap(0.5, langHoldRelease); } finally { langHoldRelease(); }
  });
}

/** The data wave now, if one is held (a page or theme change is about to re-render the shell). The caller goes on
 *  either way (the theme change must not be lost to a failed fade): an error is rethrown a task later. */
export function langHoldFlush(): void {
  if (!held) return;
  try { fadeSwap(0.5, langHoldRelease); } catch (e) { later(e); } finally { langHoldRelease(); }
}

/** Ends the hold without a fade (the shell unmounting): react-query's scheduler back, the queued notifications run in
 *  one task, one that throws does not keep back the rest. Nothing held: nothing at all, so someone else's scheduler
 *  stays. The fetching source is never touched (the shell owns it). */
export function langHoldRelease(): void {
  const round = held;
  if (!round) return;
  held = null;
  round.off(); round.h.cancel();
  window.removeEventListener("hashchange", langHoldFlush);
  notifyManager.setScheduler(defaultScheduler);
  for (const cb of round.queue) try { cb(); } catch (e) { later(e); }
}

export function __resetMLangForTests(): void {
  langHoldRelease();
  for (const j of [...open]) j();
  for (const a of [...running]) a.finish();
  running.clear();
  for (const g of copies) g.remove();
  copies.clear();
  pendingAt = -Infinity;
}
