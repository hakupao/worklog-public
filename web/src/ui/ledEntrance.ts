/** How a board enters when its first text arrives (§4, §5, §8). Pure: Led asks it, the table test pins it.
 *  "opening": the app's first load — the full ignition (里 flicker, 表 rise). "short": anything mounting later (a
 *  drawer, an overlay, a new row) — 里 rolls in from blank, 表 rises 4px, both in row order. "inSlide": mounted before
 *  the page slide ended — it rides in with the page, drawn at once; judged by the mount time, not the paint time (a
 *  late font must not turn it into a roll). `{ dir }`: an in-page swap intent is in flight (§8) — the board replaces
 *  what was there, from the trigger's direction (dir 0: as "short"). The page slide wins over an intent. */
export type Entrance = "opening" | "inSlide" | { dir: -1 | 0 | 1 } | "short" | "none";

export function entranceOf(i: { opening: boolean; still: boolean; changing?: boolean;
  pe?: { slideEnd: number } | null; mountedAt?: number; intent?: { dir: -1 | 0 | 1 } | null }): Entrance {
  if (i.opening) return "opening";
  if (i.changing) return "inSlide";              // mounted while its page change was under way (before Shell knew)
  if (i.pe && i.mountedAt !== undefined && i.mountedAt <= i.pe.slideEnd) return "inSlide";
  if (i.intent) return { dir: i.intent.dir };
  return "short";
}
