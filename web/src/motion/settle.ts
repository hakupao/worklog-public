import { d, reduced, SETTLE } from "./tokens";

/** Which queries a settle waits for: "intent" = an in-page trigger's data, "lang" = the language switch's refetch. */
export type SettleScope = "intent" | "lang";
/** The number of queries fetching in a scope; V2App injects react-query's isFetching (this module imports no api). */
let fetching: (scope: SettleScope) => number = () => 0;
export const setFetchingSource = (f: (scope: SettleScope) => number) => { fetching = f; };

export interface SettleHandle { done: Promise<void>; arm(): void; cancel(): void; readonly ended: boolean }

/** "The data this trigger asked for has landed" (§4). Polled each frame: seeing a fetch in the scope arms it (or
 *  arm(), for a trigger that sends nothing); once armed, nothing fetching and minMs past → one more frame → done.
 *  Never armed (fetching 0 from the start) is not settled: it waits for the cap. capMs always ends it; cancel() ends it
 *  at once; under reduced motion it is done before it starts. */
export function settle(o: { scope?: SettleScope; minMs?: number; capMs?: number } = {}): SettleHandle {
  const scope = o.scope ?? "intent", min = d(o.minMs ?? SETTLE.min), cap = d(o.capMs ?? SETTLE.cap), t0 = performance.now();
  let ended = false, armed = false, quiet = false, raf = 0, timer: ReturnType<typeof setTimeout> | undefined;
  let resolve!: () => void;
  const done = new Promise<void>((r) => { resolve = r; });
  const end = () => {
    if (ended) return;
    ended = true; cancelAnimationFrame(raf); clearTimeout(timer); resolve();
  };
  const tick = () => {
    raf = 0;
    if (ended) return;
    if (performance.now() - t0 >= cap) { end(); return; }
    const n = fetching(scope);
    if (n > 0) armed = true;
    const ready = armed && n === 0 && performance.now() - t0 >= min;
    if (ready && quiet) { end(); return; }      // quiet for a whole frame: the new data has painted
    quiet = ready;
    raf = requestAnimationFrame(tick);
  };
  const h: SettleHandle = { done, arm: () => { armed = true; }, cancel: end, get ended() { return ended; } };
  if (reduced()) { end(); return h; }
  timer = setTimeout(end, cap);                 // the cap holds even where frames stop (a hidden tab)
  raf = requestAnimationFrame(tick);
  return h;
}
