import { settle, type SettleHandle } from "./settle";
import { SETTLE } from "./tokens";

/* The language switch's data wave (§6 L3). setLang opens a round (langHoldBegin); useApiLang arms it once the refetch
   has gone out (before that, nothing fetching does not mean the data is in); it ends when settle says the "lang" scope
   has landed (or at the cap). While a round is open, a non-ui <Led> whose language changed keeps its old text and
   parks its final paint here; every parked paint runs in the frame the round ends, so each board switches once, with
   the data in the new language. minMs 0: the hold has no shortest time (900 is the in-page intent's), arming is
   what keeps it from ending early. */

/** A parked paint. `flush`: the round was ended by a newer switch — paint now, without the wave's delay. */
export type HeldRun = (flush: boolean) => void;
const held = new Map<object, HeldRun>();
let round: SettleHandle | null = null;

export const langHolding = () => round !== null;
export const isHeld = (k: object) => held.has(k);
/** Parks `k`'s paint (a newer one replaces the older). */
export function langHold(k: object, run: HeldRun): void { held.set(k, run); }
export function langUnhold(k: object): void { held.delete(k); }

/** Ends the round still open (its boards switch now) and opens a new one. Under reduced motion settle is over before
 *  it starts: no round, nothing is held. */
export function langHoldBegin(): void {
  if (round) release(true);
  const h = settle({ scope: "lang", minMs: 0, capMs: SETTLE.cap });
  if (h.ended) return;
  round = h;
  // only this round's own settle ends it: a superseded one resolving late finds `round` moved on
  void h.done.then(() => { if (round === h) release(false); });
}
/** The refetch is out (useApiLang): from here on, nothing fetching in the scope means the new data is in. */
export function langHoldArm(): void { round?.arm(); }
/** Ends the open round: every parked paint runs once (the wave). No round: nothing. */
export function langRelease(): void { release(false); }

function release(flush: boolean): void {
  const h = round;
  if (!h) return;
  round = null; h.cancel();
  const runs = [...held.values()];
  held.clear();
  for (const r of runs) r(flush);
}
