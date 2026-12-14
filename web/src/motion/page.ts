import { isV2Hash, parseV2Route, V2_PAGES, type V2Page } from "../route";
import { endIntent, endOpening, isOpening } from "./intent";
import { settle, type SettleHandle } from "./settle";
import { d, DUR, EASE, reduced } from "./tokens";

/** P2 page switch (§5). Phone-reachable (NoteForm): imports only route and motion/*. The header and the dock are not
 *  inside .v2-page, so they stay; the page leaves sideways, stays hidden until the new page has mounted (Shell's
 *  PAGE_MOUNTED; a lazy page shows no blank frame), then comes in from the other side. */
export const PAGE_MOUNTED = "v2:page-mounted";
const MOUNT_WAIT = 800;                                   // the longest the hidden page waits for the new one

type Dir = -1 | 0 | 1;
const pageEl = () => document.querySelector(".v2-hall > .v2-page") as HTMLElement | null;
const sign = (n: number) => Math.sign(n) as Dir;
const dirOf = (to: string, from: string) => sign(V2_PAGES.indexOf(to as V2Page) - V2_PAGES.indexOf(from as V2Page));

// gen: the newest navigate; an older one gives up after its next await. pending: the navigate in flight (its target,
// direction and the fade-out a newer call carries on from).
let gen = 0;
let pending: { to: V2Page; dir: Dir; out: Animation } | null = null;
let mountWait: (() => void) | null = null;
let entrance: { dir: Dir; mountedAt: number; slideEnd: number; h: SettleHandle } | null = null;
// A page change announced but not yet mounted: set synchronously before React renders the new page (navigate's hash
// write, a hashchange to another page), cleared when Shell's page effect runs. What mounts in between is the new page
// itself — it rides the slide, whatever order React runs the layout effects, the page effect and microtasks in.
let changing = 0;
// the page Shell last reported mounted: a hashchange to it comes too late to mark anything (see watchPageChanges)
let mountedPage: string | null = null;
const markChange = () => { changing = performance.now() || 1; };
/** A page change is under way and its page has not reported in yet (capped at MOUNT_WAIT). */
export const pageChanging = (): boolean => changing > 0 && performance.now() - changing < MOUNT_WAIT;

/** Shell's mount: marks a page change on every hashchange (and popstate) that moves to another v2 page (back /
 *  forward, a link navigate() did not see, a typed address). App's route listener is registered first, and a browser
 *  runs a microtask checkpoint after it — React may already have committed the new page (pageMountedHere) when this
 *  listener runs. So a target that is already the mounted page marks nothing (else the mark would outlive the change
 *  and swallow the entrance of whatever arrives late, up to the cap). */
export function watchPageChanges(): () => void {
  const fresh = (to: string) => isV2Hash(to) && parseV2Route(to).page !== mountedPage;
  const onHash = (e: HashChangeEvent) => {
    let from: string, to: string;
    try { from = new URL(e.oldURL).hash; to = new URL(e.newURL).hash; } catch { return; }   // replaceHash's bare event
    if (isV2Hash(from) && parseV2Route(from).page !== parseV2Route(to).page && fresh(to)) markChange();
  };
  const onPop = () => { if (mountedPage !== null && fresh(window.location.hash)) markChange(); };
  window.addEventListener("hashchange", onHash);
  window.addEventListener("popstate", onPop);
  return () => { window.removeEventListener("hashchange", onHash); window.removeEventListener("popstate", onPop); };
}

/** Resolves on PAGE_MOUNTED or after `timeout`; mountWait ends it early (its caller then finds itself superseded). */
function pageMounted(timeout: number): Promise<void> {
  return new Promise((r) => {
    const done = () => { window.removeEventListener(PAGE_MOUNTED, done); clearTimeout(id); if (mountWait === done) mountWait = null; r(); };
    const id = setTimeout(done, timeout);
    window.addEventListener(PAGE_MOUNTED, done);
    mountWait = done;
  });
}

function slideIn(el: HTMLElement, dir: Dir): void {
  el.animate([{ opacity: 0, transform: `translateX(${dir * 24}px)` }, { opacity: 1, transform: "none" }],
    { duration: d(DUR.base), easing: EASE.out });
}

/** A navigate's fade-out is under way (Dock: its open page's own key then undoes it instead of doing nothing). */
export const isNavigating = (): boolean => !!pending;

/** Every page change in the desktop shell goes through here (dock, in-page links, NoteForm). Not a v2 address (the
 *  phone shell), the same route.page with other params (§5: no slide, §8 handles it), reduced motion, or no page to
 *  move: a plain hash assignment. Rapid clicks: the newest call wins (the generation counter). */
export function navigate(href: string): void {
  const from = parseV2Route(window.location.hash).page, to = parseV2Route(href).page, el = pageEl();
  if (!isV2Hash(href) || !isV2Hash(window.location.hash) || to === from || reduced() || !el || typeof el.animate !== "function") {
    gen++;
    if (isV2Hash(href) && isV2Hash(window.location.hash) && to !== from) markChange();
    // back to the page still fading out (its hash never changed): bring it back instead of leaving it hidden
    if (pending) { pending.out.cancel(); pending = null; if (el && !reduced() && typeof el.animate === "function") slideIn(el, 0); }
    window.location.hash = href;
    return;
  }
  void go(href, to, dirOf(to, from), el);
}

async function go(href: string, to: V2Page, dir: Dir, el: HTMLElement): Promise<void> {
  const my = ++gen, at = window.location.hash;
  // a fade-out already under way (a second dock click within it) carries on from where it is; a new one starts from
  // the page as it is now (a slide-in still running is mid-way, not at opacity 1)
  let out = pending?.out;
  if (!out) {
    const cs = getComputedStyle(el);
    out = el.animate([{ opacity: cs.opacity || "1", transform: cs.transform || "none" }, { opacity: 0, transform: `translateX(${-dir * 24}px)` }],
      { duration: d(DUR.quick), easing: EASE.in, fill: "forwards" });
  }
  pending = { to, dir, out };
  await out.finished.catch(() => undefined);
  if (my !== gen) return;
  if (window.location.hash !== at) {
    pending = null; out.cancel();
    // back / forward to this very target during the fade: it has mounted already (its PAGE_MOUNTED came before this
    // waited for it), so slide it in now. Anything else (the phone shell, the same page's query): leave the hash be.
    if (isV2Hash(window.location.hash) && parseV2Route(window.location.hash).page === to) slideIn(el, dir);
    return;
  }
  const mounted = pageMounted(MOUNT_WAIT);
  markChange();
  window.location.hash = href;
  await mounted;
  if (my !== gen) return;
  pending = null;
  out.cancel();
  slideIn(el, dir);
}

/** Shell's page effect, after every route.page change. The first mount (prev null) is the app opening: no slide, no
 *  window. A change navigate() started: navigate slides the page in. Any other (back / forward, a typed address):
 *  there is no old page left to fade, so only the entrance plays, from the side the old page was on. Either way the
 *  page entrance window opens here. */
export function pageMountedHere(page: string, prev: string | null): void {
  changing = 0; mountedPage = page;
  if (prev !== null) {
    endOpening();                                         // the first real page change ends the app opening (§5)
    endIntent();                                          // and any in-page swap of the page it left (§8)
    const ours = !!pending && pending.to === page;
    const dir = ours ? pending!.dir : dirOf(page, prev);
    if (!ours && pending) { gen++; pending.out.cancel(); pending = null; mountWait?.(); }
    entrance?.h.cancel();
    const now = performance.now();
    entrance = { dir, mountedAt: now, slideEnd: now + d(DUR.base), h: settle({ scope: "intent" }) };
    const el = pageEl();
    if (!ours && el && !reduced() && typeof el.animate === "function") slideIn(el, dir);
  }
  window.dispatchEvent(new Event(PAGE_MOUNTED));
}

/** The last page entrance: its direction, when the new page mounted, when its slide ends (dir 0 fades in over the
 *  same time), and `open` while its window lasts (until settle({ scope: "intent" }) ends). Boards and canvases judge
 *  by their own mount time against slideEnd. Null before any page change and during the app opening. */
export function pageEntrance(): { dir: Dir; mountedAt: number; slideEnd: number; open: boolean } | null {
  if (!entrance || isOpening()) return null;
  return { dir: entrance.dir, mountedAt: entrance.mountedAt, slideEnd: entrance.slideEnd, open: !entrance.h.ended };
}

/** V2App's unmount (the phone shell, or no v2 at all): whatever was in flight stops here. */
export function endPageSwitch(): void {
  gen++; changing = 0; mountedPage = null;
  pending?.out.cancel(); pending = null;
  mountWait?.();
  entrance?.h.cancel(); entrance = null;
}

export function __resetPageForTests(): void {
  endPageSwitch();
  gen = 0;
}
