import { CRAWL, CRAWL_FRAME_MS, type Board } from "../led/board";
import { PITCH } from "../led/lattice";
import { degrade } from "../motion/perf";
import { reduced } from "../motion/tokens";

/* MQ3 (motion r2b 设计 §6): every <Led clip> registers here by itself. While canCrawl() a line drops its 「…」 and, when
   its text does not fit, crawls all the time in the PIDS rhythm (Board CRAWL), each line from its own staggered hold:
   里 by the board's own dots (Board.crawl), 表 by the ink twin's scrollLeft, one PITCH per CRAWL.dotMs at 15 fps. An ink
   line that fits is idle: it keeps its ellipsis and costs the shared loop nothing; once every line is idle the loop
   stops. A line is woken (measured again) by its <Led>'s paint and relayout, the web fonts arriving, and a 表 font or
   world change. Re-judged on registering, marqueeResync() (the 动效 switch), the system's reduced-motion setting and a
   world switch. No hover, no timer. */

export interface ClipEntry {
  board: Board; ink: HTMLElement;
  /** Show the whole text (true) or the clipped one again (false): the Led re-lays its segments. */
  open: (on: boolean) => void;
}
/** 表's scroll of one ink twin: where it is, its hold left, its last and last drawn frame, the textOverflow it had,
 *  the text it last measured, idle = fits (not measured again until woken) */
type InkRun = { x: number; hold: number; last: number; drawn: number; overflow: string; text: string | null; idle: boolean };
type Live = { e: ClipEntry; idx: number; shown: boolean; world: string; ink: InkRun | null };

const all = new Map<ClipEntry, Live>();
let seq = 0, raf = 0;
const canCrawl = () => !reduced() && degrade() < 2;
// the starts spread over steps of the marquee's own opening hold (设计 §6.2: MARQUEE_STAGGER is CRAWL.firstHold)
const autoHold = (l: Live) => CRAWL.firstHold * (1 + (l.idx % 8));
const worldNow = () => (document.documentElement.dataset.world === "omote" ? "omote" : "ura");

function sync(l: Live): void {
  const on = canCrawl(), world = worldNow();
  if (on === l.shown && world === l.world) return;
  l.world = world;
  if (on !== l.shown) { l.shown = on; l.e.open(on); }
  if (!on) { l.e.board.crawlOff(); inkStop(l); return; }
  if (world === "omote") { l.e.board.crawlOff(); inkStart(l); }
  else { inkStop(l); l.e.board.crawl(autoHold(l)); }
}

// ---- 表: the ink twin scrolls (its canvas is hidden there)
function inkStart(l: Live): void {
  inkStop(l);
  l.ink = { x: 0, hold: autoHold(l), last: 0, drawn: 0, overflow: l.e.ink.style.textOverflow, text: null, idle: false };
  wake(l);
}
function inkStop(l: Live): void {
  const r = l.ink;
  if (!r) return;
  l.ink = null;
  l.e.ink.scrollLeft = 0; l.e.ink.style.textOverflow = r.overflow;
}
/** Measure this line again on the next frame (设计 §6.3). Whether its text is new is read there, not here: a wake can
 *  come while ink/fx's swap still shows the staged text (new + the old one's ghost), restored a microtask later. */
function wake(l: Live): void {
  const r = l.ink;
  if (!r) return;
  r.idle = false;
  if (!raf && typeof requestAnimationFrame === "function") raf = requestAnimationFrame(inkLoop);
}
function idle(l: Live, r: InkRun): void {
  r.idle = true; r.x = 0; r.last = 0; r.drawn = 0;
  l.e.ink.scrollLeft = 0; l.e.ink.style.textOverflow = r.overflow;   // a line that fits keeps its 「…」 guard
}
function inkLoop(ts: number): void {
  raf = 0;
  let more = false;
  for (const l of all.values()) {
    const r = l.ink;
    if (!r || r.idle) continue;
    if (!canCrawl()) { sync(l); continue; }               // the 动效 switch turned on mid-scroll: back to the still line
    if (r.drawn && ts - r.drawn < CRAWL_FRAME_MS) { more = true; continue; }   // 15 fps; the skipped time is kept
    const el = l.e.ink, text = el.textContent;
    // a new text starts over from its own hold (as 里's Board.set does)
    if (text !== r.text) { r.text = text; r.x = 0; r.hold = autoHold(l); r.last = 0; r.drawn = 0; el.scrollLeft = 0; }
    const span = el.scrollWidth - el.clientWidth;
    if (span <= 1) { idle(l, r); continue; }
    more = true;
    r.drawn = ts;
    const dt = r.last ? ts - r.last : 0; r.last = ts;
    if (el.style.textOverflow !== "clip") el.style.textOverflow = "clip";
    if (r.hold > 0) { r.hold -= dt; if (r.hold <= 0 && r.x >= span) { r.x = 0; r.hold = CRAWL.restartHold; } }
    else { r.x = Math.min(span, r.x + (dt / CRAWL.dotMs) * PITCH); if (r.x >= span) r.hold = CRAWL.endHold; }
    if (el.scrollLeft !== r.x) el.scrollLeft = r.x;
  }
  if (more) raf = requestAnimationFrame(inkLoop);
}

// ---- what re-judges / wakes every line; installed with the first line, removed with the last
let attrs: MutationObserver | null = null, rmq: MediaQueryList | null = null;
const fonts = () => (typeof document !== "undefined" ? (document as Document & { fonts?: FontFaceSet }).fonts : undefined);
function resyncAll(): void { for (const l of all.values()) sync(l); }
function wakeAll(): void { for (const l of all.values()) wake(l); }
function onAttr(): void { resyncAll(); wakeAll(); }
function install(): void {
  if (typeof MutationObserver === "function") {
    attrs = new MutationObserver(onAttr);
    attrs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-world", "data-font"] });
  }
  fonts()?.addEventListener?.("loadingdone", wakeAll);
  rmq = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  rmq?.addEventListener?.("change", resyncAll);
}
function uninstall(): void {
  attrs?.disconnect(); attrs = null;
  fonts()?.removeEventListener?.("loadingdone", wakeAll);
  rmq?.removeEventListener?.("change", resyncAll); rmq = null;
  if (raf) { cancelAnimationFrame(raf); raf = 0; }
}

/** Called by every <Led clip> once its board exists; returns the cleanup (<Led>'s unmount). */
export function registerClip(e: ClipEntry): () => void {
  if (!all.size) install();
  const l: Live = { e, idx: seq++, shown: false, world: "", ink: null };
  all.set(e, l);
  sync(l);
  return () => {
    if (all.get(e) !== l) return;
    all.delete(e);
    inkStop(l);
    if (l.shown) { l.shown = false; e.board.crawlOff(); e.open(false); }
    if (!all.size) uninstall();
  };
}
/** V2App's prefs.anim effect: the 动效 switch moved, so every line is judged again. */
export function marqueeResync(): void { resyncAll(); }
/** <Led>'s paint and relayout: an idle line is measured again, a new text starts over (设计 §6.3). */
export function marqueeTouch(e: ClipEntry): void { const l = all.get(e); if (l) wake(l); }

/** Tests only (test/setup.ts afterEach). */
export function __resetMarqueeForTests(): void { all.clear(); seq = 0; uninstall(); }
