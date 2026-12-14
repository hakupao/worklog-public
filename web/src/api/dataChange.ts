import type { Query, QueryClient } from "@tanstack/react-query";
import { LIMIT } from "../motion/tokens";

/* What counts as "the data changed" (motion r2b 设计 §3.1, §4.2): a query's network answer whose data differs from its
   previous data (React Query keeps the reference for an equal answer: structural sharing), when that answer is not
   - its first answer;
   - a manual write (setQueryData: an optimistic update, a write-through, prefs) — that only moves the baseline;
   - an answer the query was marked for: the language refetch's (`lang`, only the queries it really refetches: S1),
     the fetch an observer's mount sends (`mount`, whatever the observer count: S3), or a fetch sent while the user's
     own write window is open (`write`). A mark is used up only by a non-manual success: an error or a cancel keeps
     it for the next answer (S1, S2);
   - from a query whose meta says `ownEcho` (only the user's own jobs move it: the report composer).
   The write window is open while a non-GET request is out (api/client), a mutation is pending, or an ownRefetch()
   runs, and for LIMIT.landed after the last of them ends. Only the desktop shell watches (V2App). The phone bundle
   reaches this module too (api/client, the shared language hook), so it imports only react-query's types and the
   motion tokens: nothing under led/ or world/. */

type Mark = "lang" | "mount" | "write";
interface Seen { seen: unknown; had: boolean; mark: Mark | null }

let watched: QueryClient | null = null, unsub: (() => void) | null = null;
let state = new WeakMap<Query, Seen>();
let changedAt = -Infinity, skippedAt = -Infinity, manualAt = -Infinity;
// the write window: requests out, ownRefetch() calls running, a mutation pending; `closedAt` = when the last ended
let writes = 0, own = 0, mutating = false, closedAt = -Infinity;

const now = () => performance.now();
const of = (q: Query): Seen => {
  let s = state.get(q);
  if (!s) { s = { seen: undefined, had: false, mark: null }; state.set(q, s); }
  return s;
};
const mark = (q: Query, m: Mark) => { const s = of(q); if (!s.mark) s.mark = m; };
const windowOpen = () => writes > 0 || own > 0 || mutating || now() - closedAt < LIMIT.landed;
/** Every query already fetching when the window opens, and at each mutation event while it is open, is marked too:
 *  a poll in flight when the user writes (设计 §4.2「自己的写入」1: accepted, that poll's change is not shown); and an
 *  invalidate that joins a poll in flight (a silent cancel) need not send a new "fetch" event. */
function markFetching(): void {
  if (!watched || !windowOpen()) return;
  for (const q of watched.getQueryCache().getAll()) if (q.state.fetchStatus === "fetching") mark(q, "write");
}
const opened = markFetching;
function ended(): void { if (!writes && !own && !mutating) closedAt = now(); }

/** The desktop shell's QueryClient (V2App's layout effect); returns the unsubscribe. Every query's current data is
 *  the baseline. */
export function watchDataChanges(qc: QueryClient): () => void {
  unsub?.();
  watched = qc;
  for (const q of qc.getQueryCache().getAll()) { const s = of(q); s.seen = q.state.data; s.had = true; }
  mutating = qc.isMutating() > 0;
  const offQ = qc.getQueryCache().subscribe((e) => {
    const q = e.query as Query | undefined;
    if (!q) return;
    if (e.type === "observerAdded") {
      // the observer sends its mount fetch right after addObserver (queryObserver onSubscribe): a fetch that was not
      // running before and is a microtask later is that one
      const was = q.state.fetchStatus;
      queueMicrotask(() => { if (watched === qc && was !== "fetching" && q.state.fetchStatus === "fetching") mark(q, "mount"); });
      return;
    }
    if (e.type !== "updated") return;
    const a = e.action;
    // a fetch sent (or still running) while the window is open: the "fetch" event itself, or any later one
    if (q.state.fetchStatus === "fetching" && windowOpen()) mark(q, "write");
    if (a.type !== "success") return;
    const s = of(q), had = s.had, prev = s.seen, data = q.state.data;
    s.seen = data; s.had = true;
    if (a.manual) { manualAt = now(); return; }
    if (s.mark) { s.mark = null; skippedAt = now(); return; }
    if ((q.meta as { ownEcho?: boolean } | undefined)?.ownEcho === true) return;
    if (had && prev !== undefined && data !== prev) changedAt = now();
  });
  const offM = qc.getMutationCache().subscribe((e) => {
    if (e.type !== "updated" && e.type !== "added" && e.type !== "removed") return;
    const m = qc.isMutating() > 0;
    if (m !== mutating) { mutating = m; if (m) opened(); else ended(); }
    else if (m) markFetching();   // not only a belt: a watch begun with a mutation pending had no opening scan
  });
  const off = () => { offQ(); offM(); if (unsub === off) { unsub = null; watched = null; } };
  unsub = off;
  return off;
}

/** The shared language hook, after cancelling and before the language refetch: the queries it will refetch
 *  (`refetched` = its notPrefs, and active: invalidateQueries refetches only those) take their next answer as the new
 *  language's. Nothing without a watch. */
export function markLanguageRefetch(qc: QueryClient, refetched: (q: Query) => boolean): void {
  if (watched !== qc) return;
  for (const q of qc.getQueryCache().getAll()) if (refetched(q) && q.isActive()) of(q).mark = "lang";
}

/** api/client: a non-GET request goes out / has ended (either way). */
export function writeBegan(): void { writes++; opened(); }
export function writeEnded(): void { writes = Math.max(0, writes - 1); ended(); }

/** A refetch the user's own action asked for outside the write window (a delayed invalidate, a 重试 button): its
 *  fetches, sent while `run` runs, are marked; the window stays open LIMIT.landed after it returns. */
export function ownRefetch<T>(run: () => T): T {
  own++; opened();
  try { return run(); } finally { own--; ended(); }
}

/** A network answer with new data landed within LIMIT.landed. */
export function dataJustChanged(): boolean { return now() - changedAt < LIMIT.landed; }
/** A marked answer (language, mount, own write) was skipped within LIMIT.landed (O2's tween, O4's flash ask it). */
export function answerJustSkipped(): boolean { return now() - skippedAt < LIMIT.landed; }
/** The user's own write is moving the data: the write window is open, or a manual write (setQueryData: an optimistic
 *  update, a write-through, prefs) landed within LIMIT.landed. O2's tweens do not start then (设计 §3.1: a manual write
 *  only moves the baseline; O2 review LOW-7). */
export function writeWindowOpen(): boolean { return windowOpen() || now() - manualAt < LIMIT.landed; }

/** Tests only (test/setup.ts afterEach): unwatch, clear the times, the marks and the write counts. */
export function __resetDataChangeForTests(): void {
  unsub?.(); unsub = null; watched = null;
  state = new WeakMap(); changedAt = -Infinity; skippedAt = -Infinity; manualAt = -Infinity;
  writes = 0; own = 0; mutating = false; closedAt = -Infinity;
}
