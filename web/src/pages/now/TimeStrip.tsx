import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { lit, disc } from "../../chart/canvas";
import { useCanvas } from "../../chart/useCanvas";
import { makeCalendar, type Calendar, type DayCell } from "../../cal/calendar";
import { sunTimes } from "../../cal/sun";
import { t } from "../../i18n/t";
import { bits, type Bitmap } from "../../led/bits";
import { loadPixelFont } from "../../led/fonts";
import { PITCH } from "../../led/lattice";
import type { Lang } from "../../prefs/types";
import { weekdayOfDate } from "../../predict/dates";
import { hmOf, jstDate } from "../../predict/time";
import { useV2 } from "../../ui/context";
import { Led } from "../../ui/Led";
import { C, TIER_GLOW, URA_KIND } from "../../ui/palette";
import { useWorld } from "../../world/store";
import { countdownText, rankTiers } from "./countdown";
import { useNarrow } from "./narrow";
import { cancelTween, canTween, tween } from "./tween";
import { answerJustSkipped, writeWindowOpen } from "../../api/dataChange";
import { d, DUR, EASE } from "../../motion/tokens";
import { hourTier, useMonthHours, type MonthHours } from "./useMonthHours";

type Tier = 0 | 1 | 2 | 3;
const pad = (n: number) => String(n).padStart(2, "0");
const hm = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const tierAt = (n: number) => Math.min(3, Math.max(0, n)) as Tier;
/** The date block's weekday is always the Japanese one (「火」), in every language (prototype `wdJ`). */
const WD_JA = "日月火水木金土";

/** 此刻 title block (spec §2.2; prototype now-c3a.html:260-320, 996-1094): one full-width hairline table — the
 *  countdown rows, the month calendar and the date block share one 30px header row and five body rows (six in a
 *  6-week month, at a lower row height: `.w6`). `now` is the snapshot's ms; the strip reads its JST date per minute. */
export function TimeStrip({ now }: { now: number }) {
  const { prefs, lang } = useV2();
  const today = jstDate(now);
  const cal = useMemo(() => makeCalendar(prefs.cal), [prefs.cal]);
  const rows = useMemo(() => cal.countdowns(today), [cal, today]);
  const grid = useMemo(() => cal.monthGrid(today), [cal, today]);
  const hours = useMonthHours(today);
  const w6 = grid.length > 5;
  return (
    <div className={`tstrip${w6 ? " w6" : ""}`} role="group" aria-label={t(lang, "now.time.label")}>
      <div className="ttl">
        <Countdowns rows={rows} today={today} lang={lang} payday={prefs.cal.payday} />
        <span className="vr" />
        <MonthGrid grid={grid} today={today} cal={cal} hours={hours} lang={lang} />
      </div>
      <span className="vr" />
      <DateBlock now={now} today={today} cal={cal} hours={hours} lang={lang} />
    </div>
  );
}

function Countdowns({ rows, today, lang, payday }: { rows: ReturnType<Calendar["countdowns"]>; today: string; lang: Lang; payday: number }) {
  const tiers = rankTiers(rows.length), narrow = useNarrow();
  return (
    <section className="eph">
      <div className="eph-g">
        <div className="er hd2">
          <span className="cell ttl2"><Led ui fit size={10} tier={2} text={t(lang, narrow ? "now.time.titleShort" : "now.time.title")} /></span>
          <span className="cell"><Led ui fit size={8} tier={3} text={t(lang, "now.time.h.date")} /></span>
          <span className="cell r"><Led ui fit size={8} tier={3} text={t(lang, "now.time.h.in")} /></span>
          <span className="cell r"><Led ui fit size={8} tier={3} text={t(lang, "now.time.h.biz")} /></span>
        </div>
        {rows.map((c, i) => {
          // Flighty rule: the row's rank sets the days column; the labels sit a step or so below it.
          const x = countdownText(c, today, payday, lang), r = tiers[i], lo = tierAt(Math.max(2, r + 1)), mid = tierAt(Math.max(1, r));
          return (
            <div className="er" key={c.kind}>
              <span className="cell c-kind"><Led fit size={8} tier={mid} text={x.kind} /></span>
              <span className="cell c-what"><Led clip size={8} tier={lo} className="fill" text={x.what} /></span>
              <span className="cell c-date"><Led ui fit size={8} tier={mid} text={x.date} /></span>
              <span className="cell r c-in"><Led ui fit size={8} tier={r} text={x.days} /></span>
              <span className="cell r c-biz"><Led ui fit size={8} tier={lo} text={x.biz} /></span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function MonthGrid({ grid, today, cal, hours, lang }: { grid: (DayCell | null)[][]; today: string; cal: Calendar; hours: MonthHours | null; lang: Lang }) {
  const world = useWorld(), omote = world === "omote";
  const wd = t(lang, "now.time.wd"), heads = [0, 1, 2, 3, 4, 5, 6].map((i) => wd[i]);
  const thisWeek = rowIso(cal, today);
  const tierOf = (c: DayCell) => (c.future ? 0 : hourTier(hours?.byDate.get(c.date)));

  // 里: one canvas under the table — each day a lattice patch lit at its hour tier, the digit in LED dots on top.
  const [fontTick, setFontTick] = useState(0);
  useEffect(() => { let live = true; void loadPixelFont(8, "zh").then(() => { if (live) setFontTick((n) => n + 1); }); return () => { live = false; }; }, []);
  // 设计 §5.3: the day tiers of the last 里 draw; while a tween runs, the tiers it started from, how far it is, its paint
  const tw = useRef<{ tiers: Map<string, number> | null; from: Map<string, number> | null; e: number; paint: ((e: number) => void) | null }>({ tiers: null, from: null, e: 1, paint: null });
  useEffect(() => { const k = tw.current; return () => cancelTween(k); }, []);
  const cv = useCanvas((x, w, h, offX, offY) => {
    const t = tw.current;
    // 表 draws nothing here; coming back to 里 starts a new record (its last one is from before the other world)
    if (omote) { cancelTween(t); t.tiers = null; t.from = null; t.paint = null; x.clearRect(0, 0, w, h); return; }
    const now = new Map(grid.flat().filter((c): c is DayCell => c !== null).map((c) => [c.date, tierOf(c)])), prev = t.tiers;
    const moved = (a: Map<string, number>) => [...now].some(([k, v]) => a.has(k) && a.get(k) !== v);
    // (no hours yet, or another month's still on screen: every tier reads 0, which is no picture to tween from)
    t.tiers = canTween() && hours ? now : null;
    // a poll moved some days' tiers: only those patches tween (not an answer the judgment skipped: a remount's, …)
    const start = !!t.tiers && !!prev && moved(prev) && !answerJustSkipped() && !writeWindowOpen();
    // a redraw mid-tween that moved no tier (another answer, the font) goes on with it
    const goOn = !start && !!t.tiers && !!t.from && !!prev && !moved(prev);
    if (!start && !goOn) { cancelTween(t); t.from = null; t.paint = null; x.clearRect(0, 0, w, h); drawUraMonth(x, grid, tierOf, w, h, offX, offY); return; }
    if (start) t.from = prev;
    const from = t.from!;
    t.paint = (e) => {
      t.e = e; if (e >= 1) t.from = null;
      x.clearRect(0, 0, w, h);
      drawUraMonth(x, grid, (c) => { const a = from.get(c.date) ?? tierOf(c); return e < 1 ? a + (tierOf(c) - a) * e : tierOf(c); }, w, h, offX, offY);
    };
    if (start) { t.paint(0); tween(t, (e) => t.paint?.(e)); } else t.paint(t.e);
  }, [grid, hours, omote, fontTick], undefined, { enter: true, dataDeps: [grid, hours] });
  // 表: a day whose tier moved fades its cell colour over (the cells are DOM there). A cell is read again only when its
  // class or tier changed; one still in its own fade starts the next from the colour on screen.
  const gridRef = useRef<HTMLDivElement>(null), cells = useRef<Map<string, { sig: string; bg: string }> | null>(null);
  const fades = useRef(new WeakMap<Element, Animation>());
  useLayoutEffect(() => {
    const g = gridRef.current;
    if (!g || !omote || !canTween() || !hours) { cells.current = null; return; }
    const old = cells.current, now = new Map<string, { sig: string; bg: string }>(), skip = answerJustSkipped() || writeWindowOpen();
    for (const el of g.querySelectorAll<HTMLElement>(".day[data-date]")) {
      const k = el.dataset.date!, sig = `${el.className}|${el.dataset.h}`, was = old?.get(k);
      if (was && was.sig === sig) { now.set(k, was); continue; }
      const fade = fades.current.get(el), on = fade?.playState === "running";
      const shown = on ? getComputedStyle(el).backgroundColor : was?.bg;   // (no record yet: nothing to fade from)
      fade?.cancel();
      const bg = getComputedStyle(el).backgroundColor;
      now.set(k, { sig, bg });
      if (was && shown !== bg && !skip && typeof el.animate === "function")
        fades.current.set(el, el.animate([{ backgroundColor: shown }, { backgroundColor: bg }], { duration: d(DUR.base), easing: EASE.out }));
    }
    cells.current = now;
  }, [hours, grid, omote]);

  return (
    <div className="calz">
      <div ref={gridRef} className={`cal-g${omote ? " om" : ""}`} role="grid" aria-label={t(lang, "now.time.cal", { m: Number(today.slice(5, 7)) })}>
        <div className="hd-row" role="row">
          {omote && <span className="ch iso"><Led ui fit size={8} tier={3} text={t(lang, "now.time.iso")} /></span>}
          {heads.map((h, i) => (
            <span key={i} className={`ch${i === 0 || i === 6 ? " we" : ""}`} role="columnheader">
              <Led ui fit size={8} tier={i === 0 || i === 6 ? 3 : 2} color={i === 0 || i === 6 ? URA_KIND.weekend : undefined} text={h} />
            </span>
          ))}
        </div>
        {grid.map((wk, j) => {
          const iso = rowIso(cal, wk.find((c): c is DayCell => c !== null)!.date);
          return (
            <div className="wk-row" role="row" key={j}>
              {omote && <span className="iso"><Led ui fit size={8} tier={iso === thisWeek ? 1 : 3} text={`W${iso}`} /></span>}
              {wk.map((c, i) => {
                if (!c) return <span key={i} className="day nil" />;
                const min = hours?.byDate.get(c.date), hol = cal.holidayName(c.date, lang);
                const cls = `day${c.off ? " off" : ""}${c.kind ? ` k-${c.kind}` : ""}${c.holiday ? " hol" : ""}${c.today ? " today" : ""}${c.future ? " future" : ""}`;
                const label = `${c.date}${hol ? ` ${hol}` : ""}${!c.future && min ? ` ${(min / 60).toFixed(1)}h` : ""}`;
                return (
                  <span key={i} role="gridcell" className={cls} data-date={c.date} data-h={tierOf(c)} aria-label={label} aria-current={c.today ? "date" : undefined}>
                    <span className="dn" aria-hidden="true">{c.d}</span>
                  </span>
                );
              })}
            </div>
          );
        })}
        <canvas ref={cv} className="cal-cv" aria-hidden="true" />
      </div>
    </div>
  );
}

/** A Sunday-first row is numbered by its week (10/25 Sun – 10/31 Sat = W44), from any of its dates; on a Sunday the
 *  highlighted row and the date block's W agree. */
function rowIso(cal: Calendar, date: string): number {
  return cal.ephemeris(date).week;
}

/** Patch brightness per hour tier 1..4 (prototype `lv`). */
const LV = [0, 0.08, 0.16, 0.27, 0.4];
/** LV at a tier; a fractional tier (设计 §5.3: the tween between two) lies between its neighbours. */
const lv = (t: number) => { const a = Math.floor(t), f = t - a; return f ? (LV[a] ?? 0) * (1 - f) + (LV[a + 1] ?? 0) * f : LV[t] ?? 0; };
/** A 祝日 / break / weekend patch is drawn in its kind's hue (URA_KIND) at this floor, so the cell's colour reads even
 *  without hours (a future one at KIND_FUTURE of it); with hours it climbs by KIND_HOURS·LV[tier], so the hour tier still
 *  reads above the floor. The digit stays the warm LED white. */
const KIND_FIELD = 0.42, KIND_FUTURE = 0.75, KIND_HOURS = 0.8;

/** The digit's origin (lattice indices) so that its lit dots, not its 8-row em box, sit centred in the patch
 *  [i0, i1] × [j0, j1]: the 8px digits light rows 0–5 only, and centring the em box put their top row on the patch edge. */
export function glyphOrigin(b: Bitmap, i0: number, i1: number, j0: number, j1: number): { ox: number; oy: number } {
  let r0 = b.h, r1 = -1, q0 = b.w, q1 = -1;
  for (let r = 0; r < b.h; r++) for (let q = 0; q < b.w; q++) {
    if (!b.on[r * b.w + q]) continue;
    r0 = Math.min(r0, r); r1 = Math.max(r1, r); q0 = Math.min(q0, q); q1 = Math.max(q1, q);
  }
  if (r1 < 0) return { ox: i0, oy: j0 };
  return { ox: i0 + Math.floor((i1 - i0 + 1 - (q1 - q0 + 1)) / 2) - q0, oy: j0 + Math.floor((j1 - j0 + 1 - (r1 - r0 + 1)) / 2) - r0 };
}

/** Today's field floor: a dim warm patch even before today has hours; with hours it lights at its tier (review I1). */
const TODAY_FIELD = 0.2;

/** 里 month field on the page-wide PITCH lattice. Every day is a patch of dots that keeps one clear dot from the strip's
 *  hairlines; future days and days without hours show only the unlit board. Today (T10 verdict 5): no ring — a 7-row
 *  patch (at the old 3px lattice; ~1.5× the rows at PITCH 2, the rule kept) had no room for a ring or an underline with
 *  a clear dot to a 6-row digit — but its field in the warm hue at its
 *  hour tier (at least TODAY_FIELD) under a digit at full brightness and full glow, the brightest digit of the month. */
export function drawUraMonth(x: CanvasRenderingContext2D, grid: (DayCell | null)[][], tierOf: (c: DayCell) => number,
  w: number, h: number, offX: number, offY: number, bitsFn: (text: string, size: 8, glyph: "zh") => Bitmap = bits): void {
  const CW = w / 7, CH = h / grid.length, P = PITCH, H = P / 2, R = P * 0.4;
  // lattice indices whose dot centre (off + k·P + P/2) lies inside [a, b]
  const span = (a: number, b: number, off: number): [number, number] => [Math.ceil((a - off - H) / P), Math.floor((b - off - H) / P)];
  grid.forEach((wk, j) => wk.forEach((c, i) => {
    if (!c) return;
    const [i0, i1] = span(i * CW + 2, (i + 1) * CW - 2, offX), [j0, j1] = span(j * CH + 2.6, (j + 1) * CH - 2.6, offY);
    const tier = tierOf(c);
    for (let jj = j0; jj <= j1; jj++) for (let ii = i0; ii <= i1; ii++) {
      const px = offX + ii * P + H, py = offY + jj * P + H;
      if (c.today) { x.globalAlpha = Math.max(TODAY_FIELD, lv(tier)); lit(x, px, py, R, C.WARM, 0.2); x.globalAlpha = 1; continue; }
      if (c.kind && (c.future || !tier)) { x.globalAlpha = c.future ? KIND_FIELD * KIND_FUTURE : KIND_FIELD; lit(x, px, py, R, URA_KIND[c.kind], 0.2); x.globalAlpha = 1; continue; }
      if (c.future || !tier) { disc(x, px, py, P * 0.3, "rgba(255,236,214,.05)"); continue; }
      x.globalAlpha = c.kind ? KIND_FIELD + KIND_HOURS * lv(tier) : lv(tier);
      lit(x, px, py, R, c.kind ? URA_KIND[c.kind] : C.AMBER, 0.2);
      x.globalAlpha = 1;
    }
    // the digit, centred in its patch; on today's field its dots replace the field's
    const b = bitsFn(String(c.d), 8, "zh");
    if (!b.w) return;
    const { ox, oy } = glyphOrigin(b, i0, i1, j0, j1);
    x.globalAlpha = c.today ? 1 : c.future ? (c.kind ? 0.3 : 0.18) : tier ? 0.95 : 0.6;
    for (let r = 0; r < b.h; r++) for (let q = 0; q < b.w; q++) {
      if (b.on[r * b.w + q]) lit(x, offX + (ox + q) * P + H, offY + (oy + r) * P + H, R, C.WARM, c.today ? TIER_GLOW[0] : 0.6);
    }
    x.globalAlpha = 1;
  }));
}

function DateBlock({ now, today, cal, hours, lang }: { now: number; today: string; cal: Calendar; hours: MonthHours | null; lang: Lang }) {
  const eph = cal.ephemeris(today), biz = cal.bizOfMonth(today), sun = sunTimes(today), narrow = useNarrow();
  const md = `${today.slice(5, 7)}/${today.slice(8, 10)}`;
  const rec = hours
    ? t(lang, "now.time.rec", { a: hours.recorded, b: hours.pastDays })
    : t(lang, "now.time.rec", { a: "-", b: Number(today.slice(8, 10)) });
  return (
    <section className="tbz">
      <div className="tb">
        <div className="c c-bas"><Led ui fit size={8} tier={3} text={t(lang, "now.time.basis", { t: `${md} ${hmOf(now)}` })} /></div>
        <div className="c c-date dom"><Led ui fit size={narrow ? 10 : 12} tier={0} text={[{ t: `${today} ` }, { t: WD_JA[weekdayOfDate(today) % 7], glyph: "ja" }]} /></div>
        <div className="c c-wk"><Led ui fit size={8} tier={2} text={`W${eph.week} · FY${eph.fy} Q${eph.fq}`} /></div>
        <div className="c c-biz">
          <Led ui fit size={8} tier={2} text={biz.index ? t(lang, "now.time.biz", { a: biz.index, b: biz.total, c: biz.left }) : t(lang, "now.time.off", { c: biz.left })} />
        </div>
        <div className="c c-war"><Led fit size={8} tier={2} text={[{ t: eph.wareki, glyph: "ja" }]} /></div>
        <div className="c c-rec"><Led ui fit size={8} tier={3} text={rec} /></div>
        <div className="c c-sun"><Led ui fit size={8} tier={3} text={t(lang, "now.scene.sunset", { t: hm(Math.round(sun.set)) })} /></div>
        <div className="c c-rise"><Led ui fit size={8} tier={3} text={t(lang, "now.time.sunrise", { t: hm(Math.round(sun.rise)) })} /></div>
        <div className="c c-foot"><Led ui clip size={8} tier={3} className="fill" text={t(lang, "now.time.foot", { m: Number(today.slice(5, 7)) })} /></div>
      </div>
    </section>
  );
}
