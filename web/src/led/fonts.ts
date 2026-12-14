import fp8jp from "./fonts/fp8-jp.woff2?url";
import fp8sc from "./fonts/fp8-sc.woff2?url";
import fp10jp from "./fonts/fp10-jp.woff2?url";
import fp10sc from "./fonts/fp10-sc.woff2?url";
import fp12jp from "./fonts/fp12-jp.woff2?url";
import fp12sc from "./fonts/fp12-sc.woff2?url";
import type { Glyph } from "../prefs/types";

export type PixelSize = 8 | 10 | 12;
const URLS: Record<string, string> = {
  "fp8-jp": fp8jp, "fp8-sc": fp8sc, "fp10-jp": fp10jp, "fp10-sc": fp10sc, "fp12-jp": fp12jp, "fp12-sc": fp12sc,
};

export const pixelFamily = (size: PixelSize, glyph: Glyph) => `fp${size}-${glyph === "ja" ? "jp" : "sc"}`;

const loading = new Map<string, Promise<void>>();
const loaded = new Set<string>();
const failed = new Set<string>();   // DL2 (motion r2a 设计 §7.2): a cut that failed is not waited for again
const noFontApi = () => typeof FontFace === "undefined" || typeof document === "undefined" || !document.fonts;
/** True once the cut is in `document.fonts` (always true without a FontFace API, e.g. jsdom). Before that a canvas
 *  draws in the fallback face, so bits() must not cache what it sampled. Not `document.fonts.check()`: the face is only
 *  added after it loads, and check() answers true when no registered face matches the family. */
export const pixelFontReady = (size: PixelSize, glyph: Glyph) => noFontApi() || loaded.has(pixelFamily(size, glyph));
/** Loads one cut on demand (spec §10.1: only the sizes and scripts a page uses). Idempotent. */
export function loadPixelFont(size: PixelSize, glyph: Glyph): Promise<void> { return loadFamily(pixelFamily(size, glyph)); }
function loadFamily(fam: string): Promise<void> {
  if (noFontApi()) return Promise.resolve();
  let p = loading.get(fam);
  if (!p) {
    const face = new FontFace(fam, `url(${URLS[fam]})`);
    p = face.load().then((f) => { document.fonts.add(f); loaded.add(fam); failed.delete(fam); })
      .catch((e) => { loading.delete(fam); failed.add(fam); console.error(`[led] font ${fam} failed`, e); });
    loading.set(fam, p);
  }
  return p;
}

/* DL2 (设计 §7.2–7.3): a 里 canvas or chart redrawn for a new language waits for the cuts it draws in, so its text is
   drawn once, in its own face. */

/** Those of `fams` not loaded yet — one not asked for yet is asked for now (a draw can run before the component's own
 *  font effect) — as one promise that settles (loaded or failed) with them; null when all are in, or failed (never
 *  waited for again, so a broken cut cannot hold a draw forever). */
export function pixelFontsLoading(fams: Iterable<string>): Promise<void> | null {
  if (noFontApi()) return null;
  const p = [...fams].filter((f) => !loaded.has(f) && !failed.has(f) && f in URLS).map((f) => loadFamily(f));
  return p.length ? Promise.all(p).then(() => undefined) : null;
}
/** The cuts `f` draws text in: bits() notes each one it is asked for while a collection is open. */
let noted: Set<string> | null = null;
export function collectCuts(f: () => void): Set<string> {
  const prev = noted, mine = new Set<string>();
  noted = mine;
  try { f(); } finally { noted = prev; }
  return mine;
}
export function noteCut(size: PixelSize, glyph: Glyph): void { noted?.add(pixelFamily(size, glyph)); }
/** This cut has been asked for and has neither loaded nor failed (ECharts, 设计 §7.2). */
export const pixelFontLoading = (size: PixelSize, glyph: Glyph) => { const f = pixelFamily(size, glyph); return loading.has(f) && !loaded.has(f) && !failed.has(f); };
/** Some cut is on its way (asked for, neither loaded nor failed): a redraw now may have to wait, so useCanvas keeps a
 *  snapshot of the old picture only then (设计 §7.3 第 2 条). */
export const pixelFontsInFlight = () => { for (const f of loading.keys()) if (!loaded.has(f) && !failed.has(f)) return true; return false; };
