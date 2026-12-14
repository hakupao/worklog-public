import { useEffect, useLayoutEffect, useRef } from "react";
import { dataJustChanged } from "../api/dataChange";
import { enter, swap } from "../ink/fx";
import { glyphOf, htmlLang } from "../i18n/t";
import { Board } from "../led/board";
import { clipSegs, segsWidth, type Seg } from "../led/compose";
import { loadPixelFont } from "../led/fonts";
import { PITCH } from "../led/lattice";
import { motion } from "../led/motion";
import { activeIntent, isOpening } from "../motion/intent";
import { isHeld, langHold, langHolding, langUnhold } from "../motion/langHold";
import { pageChanging, pageEntrance } from "../motion/page";
import { offScreen, rippleMs } from "../motion/ripple";
import { swapIn } from "../motion/swap";
import { d, DUR, rankDelay, reduced, STAGGER } from "../motion/tokens";
import { registerSlot, unregisterSlot, type Slot } from "../led/registry";
import type { Glyph } from "../prefs/types";
import { useWorld } from "../world/store";
import { markChange } from "./changeMark";
import { marqueeTouch, registerClip, type ClipEntry } from "./marquee";
import { useV2 } from "./context";
import { entranceOf } from "./ledEntrance";
import { C, TIER_GLOW } from "./palette";

export type LedSeg = { t: string; kind?: "live" | "alert" | "dim" | "code"; color?: string; glyph?: Glyph };
export interface LedProps {
  text: string | LedSeg[]; tier?: 0 | 1 | 2 | 3; size?: 8 | 10 | 12; scale?: 1 | 2; color?: string;
  ui?: boolean; fit?: boolean; clip?: boolean; align?: "left" | "right" | "center"; task?: string; still?: boolean; className?: string;
  /** 表: the type wraps to its cell instead of one cut line (LedLines, the 週報 cells — S2c §1). */
  wrapInk?: boolean;
}

const KIND_COLOR = { live: C.GREEN, alert: C.RED, dim: C.DIM } as const;
const KIND_CLASS = { live: "i-g", alert: "i-r", dim: "i-dim", code: "i-code" } as const;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const HEX = /^#[0-9a-f]{3,8}$/i;   // every palette colour is a hex literal; anything else never reaches a style attribute
const segsOf = (v: string | LedSeg[]): LedSeg[] => (typeof v === "string" ? [{ t: v }] : v);
type Trig = "load" | "world" | "lang" | "data" | "color";
/** How a paint moves: "rip" a language ripple's (里 morph, 表 slide), "auto" the trigger's own fx, "none" no fx. */
type Move = "rip" | "auto" | "none";
type Last = { key: string; lang: string; world: string; color: string };

export function Led({ text, tier = 1, size = 10, scale = 1, color = C.AMBER, ui = false, fit = false, clip = false, align, task, still = false, className, wrapInk = false }: LedProps) {
  const { lang } = useV2(), world = useWorld();
  const cvRef = useRef<HTMLCanvasElement>(null), inkRef = useRef<HTMLSpanElement>(null);
  const boardRef = useRef<Board | null>(null);
  // when this board was built: the page entrance window judges by it (§5), not by when the font let it paint
  const mountedAt = useRef(0), mountedInChange = useRef(false);
  // the latest paint: a delayed or held switch (motion M4) draws whatever the newest render says
  const paintRef = useRef<((trig: Trig, how: Move) => void) | null>(null);
  // the language hold's key for this board, and the pending ripple-delayed paint (§6; 0 = none pending)
  const me = useRef<object>({}).current;
  const wave = useRef(0);
  const last = useRef<Last | null>(null);
  // a board rebuilt for a new tier (计划 status / dim) keeps the text it showed (§8): the change that follows rolls
  // from that text instead of entering from blank; `restored`: this build took it over
  const kept = useRef<{ last: Last; cur: Board["cur"]; size: number; scale: number } | null>(null);
  const restored = useRef(false);
  // MQ3 (ui/marquee, 设计 §6): a clip board's line in the marquee, and whether it shows its whole text (crawling)
  const clipLine = useRef<ClipEntry | null>(null), unclipped = useRef(false);
  const glyph: Glyph = glyphOf(lang);       // data text arrives in the display language too (S1 X-Lang)
  const inkLang = htmlLang(lang);
  const segs = segsOf(text);
  const key = JSON.stringify(segs);

  // LED segments for the board as it is laid out right now: kinds → colours, then fit / clip to the width.
  const ledSegs = (b: Board): Seg[] => {
    let out: Seg[] = segs.map((s) => ({ t: s.t, glyph: s.glyph, color: s.kind && s.kind !== "code" ? KIND_COLOR[s.kind] : s.color }));
    if (fit) {
      const px = `${Math.ceil((segsWidth(out, size, glyph) * scale + 1) * PITCH + PITCH)}px`;
      if (b.cv.style.width !== px) { b.cv.style.width = px; b.resize(); }
    }
    if (clip && !unclipped.current) {
      const avail = Math.floor((b.cv.getBoundingClientRect().width - PITCH) / PITCH);
      out = clipSegs(out, avail, (x) => segsWidth(x, size, glyph) * scale, C.DIM);
    }
    return out;
  };
  // A resize re-lays the text (re-clips, re-fits) without animating — prototype hall.js relayout().
  const relayout = useRef<() => void>(() => {});
  relayout.current = () => {
    const b = boardRef.current;
    if (!b || !last.current) return;
    b.resize();
    b.set(ledSegs(b), { animate: false, glyph, color });
    if (clipLine.current) marqueeTouch(clipLine.current);
  };

  // Board lifetime = component lifetime; the slot is how the world transitions find this board.
  useLayoutEffect(() => {
    const cv = cvRef.current!, ink = inkRef.current!;
    cv.style.height = `${(size * scale + 1) * PITCH + PITCH}px`;
    const b = new Board(cv, { size, scale, color, glyph, align, marquee: !clip && !fit && !wrapInk, glow: TIER_GLOW[tier], snap: true });
    boardRef.current = b;
    const k = kept.current; kept.current = null;
    if (k?.cur && k.size === size && k.scale === scale) { b.cur = k.cur; b.draw(); last.current = k.last; restored.current = true; }
    mountedAt.current = performance.now(); mountedInChange.current = pageChanging();
    const slot: Slot = { board: b, ink };
    registerSlot(slot);
    const enterH = () => b.hover(true), leaveH = () => b.hover(false);
    cv.addEventListener("pointerenter", enterH); cv.addEventListener("pointerleave", leaveH);
    // every <Led clip> is in the marquee by itself (设计 §6.1): the call sites stay as they are
    const line: ClipEntry | null = clip ? { board: b, ink, open: (on) => { unclipped.current = on; relayout.current(); } } : null;
    clipLine.current = line;
    const offClip = line ? registerClip(line) : null;
    let ro: ResizeObserver | null = null, rt = 0;
    if (typeof ResizeObserver === "function") {
      ro = new ResizeObserver(() => { cancelAnimationFrame(rt); rt = requestAnimationFrame(() => relayout.current()); });
      ro.observe(cv.parentElement ?? cv);
    }
    return () => {
      ro?.disconnect(); cancelAnimationFrame(rt);
      offClip?.(); clipLine.current = null; unclipped.current = false;
      cv.removeEventListener("pointerenter", enterH); cv.removeEventListener("pointerleave", leaveH);
      // a board held for the language wave, or waiting for its ripple, still shows its old text: the rebuilt board must
      // still switch with its wave (its kept `lang` no longer matches, so the next paint is a language change again)
      const waiting = isHeld(me) || wave.current !== 0;
      if (last.current) kept.current = { last: waiting ? { ...last.current, lang: "" } : last.current, cur: b.cur, size, scale };
      langUnhold(me); clearTimeout(wave.current); wave.current = 0;
      unregisterSlot(slot); b.dispose(); boardRef.current = null; last.current = null;
    };
    // a board is rebuilt only when its geometry options change
  }, [size, scale, tier, clip, fit, align, wrapInk]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const b = boardRef.current, ink = inkRef.current;
    if (!b || !ink) return;
    let cancelled = false;
    // the hold may end while this board's new-language font loads; it still switches as part of that wave
    const waveOpen = langHolding();
    // every cut a segment draws in (a ja segment in a zh UI: countdown kinds, holiday names), not just the page's
    Promise.all([...new Set(segs.map((s) => s.glyph ?? glyph))].map((g) => loadPixelFont(size, g))).then(() => {
      if (cancelled || boardRef.current !== b) return;
      const prev = last.current;
      const trig: Trig | null = !prev ? "load" : prev.world !== world ? "world" : prev.lang !== lang ? (ui ? "lang" : "data") : prev.key !== key ? "data" : prev.color !== color ? "color" : null;
      // r2b 设计 §4.5: only new data glows — a text change in the same language (and world: trig "data" says so),
      // right after a network answer brought new data, outside any page switch, in-page swap intent or the opening
      const fresh = trig === "data" && prev!.lang === lang && dataJustChanged() && !activeIntent() && !pageChanging() && !isOpening();
      last.current = { key, lang, world, color };
      // ink twin (always written; it is the accessible text in both worlds)
      const html = segs.map((s) => {
        const cls = s.kind ? KIND_CLASS[s.kind] : "";
        const style = s.kind === "code" && s.color && HEX.test(s.color) ? ` style="--lc:${esc(s.color)}"` : "";
        return `<span lang="${s.glyph ? (s.glyph === "ja" ? "ja" : "zh-CN") : inkLang}"${cls ? ` class="${cls}"` : ""}${style}>${esc(s.t)}</span>`;
      }).join("");
      // a restored board whose text did not change still has to fit / clip to its new geometry (and its twin say it)
      const wasRestored = restored.current; restored.current = false;
      if (!trig) { if (wasRestored) { relayout.current(); swap(ink, html, "lang", "none"); } return; }
      // how this board enters (§4, §5, §8): the app opening ignites; mounted inside a page slide it rides in drawn;
      // under an in-page swap intent it replaces from the trigger's direction; anything else rolls / rises in, in row order
      const ent0 = trig === "load" ? entranceOf({ opening: isOpening(), still, changing: mountedInChange.current, pe: pageEntrance(), mountedAt: mountedAt.current, intent: activeIntent() }) : null;
      const dir = typeof ent0 === "object" && ent0 ? ent0.dir : 0;

      paintRef.current = (trig, how) => {
        if (boardRef.current !== b) return;
        const rip = how === "rip", quiet = how === "none";
        if (trig !== "color") {
          swap(ink, html, trig === "lang" ? "lang" : "data", world === "omote" && !still && !quiet && (trig === "lang" || trig === "data") ? (rip ? "slide" : undefined) : "none");
          // 表's crawl measures the twin: now (a new text starts over), and again once its swap slide is over (设计 §6.3)
          const line = clipLine.current;
          if (line) {
            marqueeTouch(line);
            const an = typeof ink.getAnimations === "function" ? ink.getAnimations({ subtree: true }) : [];
            if (an.length) void Promise.allSettled(an.map((a) => a.finished)).then(() => { if (clipLine.current === line) marqueeTouch(line); });
          }
        }
        // 表 page entrance: each twin enters once its text exists (Shell cannot: the text arrives after the font).
        if (trig === "load" && world === "omote") {
          if (ent0 === "opening") enter([ink]);
          else if (ent0 !== "inSlide") rankDelay(ink, (ms) => swapIn(ink, "omote", dir, ms));
        }

        // LED. The first text re-measures: the board was sized when it was created, and a parent that never resizes
        // after that (no ResizeObserver change to re-lay it) would keep that early width (计划 page, sub-project 5).
        if (trig === "load") b.resize();
        const bsegs = ledSegs(b);
        if (trig === "world" || trig === "color") { b.resize(); b.set(ledSegs(b), { animate: false, glyph, color }); return; }
        if ((still || quiet) && trig !== "load") { b.set(bsegs, { animate: false, glyph, color }); return; }
        if (world === "omote" || ent0 === "inSlide") {
          b.set(bsegs, { animate: false, glyph, color });
          // (the paint's own trig: a held / wave paint of this closure comes back as "lang")
          if (fresh && world === "omote" && trig === "data") markChange(ink);
          return;
        }
        if (trig === "load" && dir !== 0) {
          // a swap with a direction: the board is drawn at once and the whole canvas slides in, in row order
          b.set(bsegs, { animate: false, glyph, color });
          rankDelay(b.cv, (ms) => { if (boardRef.current === b) swapIn(b.cv, "ura", dir, ms); });
        } else if (trig === "load" && ent0 !== "opening") {
          // the text is set now (board.cur is right at once); only the roll's start waits for the row-order stagger,
          // and only while this set is still the board's latest
          b.set(bsegs, { fx: "roll", fromBlank: true, glyph, color, dur: DUR.base, delay: d(STAGGER.max) });
          const at = b.at;
          rankDelay(b.cv, (ms) => { if (boardRef.current === b && b.at === at) b.retime(ms); });
        } else if (trig === "load") b.set(bsegs, { fx: motion.fx.load, fromBlank: true, glyph, color });
        else if (trig === "lang") b.set(bsegs, { fx: rip ? "morph" : motion.fx.lang, glyph, color });
        else b.set(bsegs, { fx: motion.fx.data, glyph, color, fresh: fresh && trig === "data" });
      };
      // every paint goes through here; a language switch spreads from where it was clicked (k = 1 the UI wave, 0.5 the
      // data wave),
      // drawing whatever the newest render says when its delay is up. A board wholly off screen switches at once,
      // without an fx (offScreen)
      const go = (t: Trig, k: number, rip = k > 0) => {
        clearTimeout(wave.current); wave.current = 0;
        const el = world === "omote" ? ink : b.cv;
        if (!k || reduced()) { paintRef.current?.(t, rip && !reduced() ? "rip" : "auto"); return; }
        if (offScreen(el)) { paintRef.current?.(t, "none"); return; }
        wave.current = window.setTimeout(() => { wave.current = 0; paintRef.current?.(t, "rip"); }, rippleMs(el, k));
      };
      // a non-ui board whose language changed (or one already waiting) keeps its old text until the data wave, then
      // switches once, with the refetched text; a newer switch ending the round (flush) paints it at once. A `still`
      // board (the header clock) never animates a change, so holding it would only freeze it: it paints as it comes
      const inWave = !ui && !still && trig !== "load" && trig !== "world" && (prev!.lang !== lang || isHeld(me));
      // a world switch while held: the board shows its old text in the new world and keeps waiting for the wave
      if (trig === "world" && isHeld(me)) { b.resize(); b.draw(); return; }
      if (inWave && langHolding()) {
        clearTimeout(wave.current); wave.current = 0;
        langHold(me, (flush) => go("lang", flush ? 0 : 0.5, true));
        return;
      }
      langUnhold(me);
      // (a board rebuilt while its data-wave paint was pending still takes that wave)
      if (inWave && (waveOpen || wasRestored)) go("lang", 0.5);
      else go(trig, trig === "lang" ? 1 : 0);
    });
    return () => { cancelled = true; };
    // tier / align rebuild the board above, so they must re-run this to draw on the new one
  }, [key, lang, world, glyph, size, scale, color, fit, clip, tier, align]); // eslint-disable-line react-hooks/exhaustive-deps

  const big = scale > 1 ? " x2" : "", blk = wrapInk ? " iwrap" : clip || !fit ? " iblk" : "";
  return (
    <>
      <canvas ref={cvRef} aria-hidden="true" data-tier={tier} data-task={task} className={className} />
      <span ref={inkRef} className={`ink t${tier} s${size}${big}${blk}`} data-task={task} />
    </>
  );
}
