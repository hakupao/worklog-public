import { settle, type SettleHandle } from "./settle";

/** An in-page content change under way (§4): its direction, and its life = settle({ scope: "intent" }). */
export interface Intent { id: number; dir: -1 | 0 | 1; at: number; arm(): void; end(): void }

let seq = 0;
let cur: { it: Intent; h: SettleHandle } | null = null;
let opening: SettleHandle | null = null;

/** A new intent replaces the last (whose settle is cancelled). A client-only trigger (sends no request) calls .arm()
 *  right after, so it ends at minMs + 1 frame rather than at the cap. `capMs`: a shorter cap, for a trigger whose
 *  queries settle cannot see (the composer's) — it calls .end() itself once its data has landed. */
export function swapIntent(dir: -1 | 0 | 1, o: { capMs?: number } = {}): Intent {
  cur?.h.cancel();
  const h = settle({ scope: "intent", capMs: o.capMs });
  const it: Intent = { id: ++seq, dir, at: performance.now(), arm: () => h.arm(), end: () => h.cancel() };
  cur = { it, h };
  return it;
}
/** The intent in flight, or null once its settle has ended. */
export const activeIntent = (): Intent | null => (cur && !cur.h.ended ? cur.it : null);

/** A page change (motion/page) ends whatever in-page intent was in flight: the next page's late boards and canvases
 *  must not take the old page's swap. */
export function endIntent(): void { cur?.h.cancel(); cur = null; }

/** The app opening (V2App's first mount, once): until its data settles, boards play the full ignition. */
export function beginOpening(): void { opening?.cancel(); opening = settle({ scope: "intent" }); }
export const isOpening = (): boolean => !!opening && !opening.ended;
/** V2App's unmount: the opening (and its frame polling) ends now instead of at its cap. */
export function endOpening(): void { opening?.cancel(); opening = null; }

export function __resetIntentForTests(): void {
  cur?.h.cancel(); cur = null;
  endOpening();
}
