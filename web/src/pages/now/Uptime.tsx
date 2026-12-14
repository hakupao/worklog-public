import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { answerJustSkipped } from "../../api/dataChange";
import { useMachineRuns } from "../../api/queries";
import type { MachineRuns } from "../../api/types";
import { disc, lit } from "../../chart/canvas";
import { useCanvas } from "../../chart/useCanvas";
import { t } from "../../i18n/t";
import { brighten, glowLevel } from "../../led/glow";
import { PITCH } from "../../led/lattice";
import { degrade } from "../../motion/perf";
import { d, DUR, reduced } from "../../motion/tokens";
import { useV2 } from "../../ui/context";
import { Led } from "../../ui/Led";
import { machineLabel } from "../../ui/machine";
import { C } from "../../ui/palette";
import { useWorld } from "../../world/store";

/* The harvest uptime board on the desktop 此刻 (motion r2b 设计 §7): one row per machine (useMachineRuns, the
   5-minute poll) × its last 24 hourly slots, lit = a harvest ran in that hour, dim = none. Still, except once: when a
   machine's newest run arrives (its last_run_at moves on in a poll's answer), that machine's newest slot flashes with
   the 余辉 curve of led/glow. Not on the first render, a language or world switch (last_run_at the same / not a
   dependency), nor for an answer the data-change judgment skipped (a remount's late answer, a language refetch, the
   user's own write: answerJustSkipped, 设计 §4.2); not under reduced() or from degrade 3 (设计 §3.3). */

/** 表's cells: lit = ov.css --color-accent, none = ov.css --ov-line (设计 §7). */
const OMOTE_ON = "#0e7c86", OMOTE_OFF = "#e3e7ec";
/** 里's unlit dot, and how many lattice dots a slot is wide and high. */
const URA_OFF = "rgba(255,236,214,.08)", SLOT_DOTS = 3, ROW_DOTS = 3;

export function Uptime() {
  const { lang } = useV2();
  const world = useWorld();
  const runs = useMachineRuns();
  const rows = (Array.isArray(runs.data) ? runs.data : [])
    .filter((r): r is MachineRuns => !!r && typeof r.name === "string" && Array.isArray(r.hours));
  // 设计 §7「高度」(user 11/16): shown only when the side column has room for the whole board with one row of each
  // list kept. The board's height is the one measured the last time it showed with this many rows in this world; not
  // measured yet → it shows for one layout pass to be measured, and the decision lands before the paint.
  const el = useRef<HTMLElement>(null);
  const [size, setSize] = useState<{ key: string; h: number } | null>(null);
  const [room, setRoom] = useState(true);
  const key = `${rows.length}|${world}`, measuring = size?.key !== key;
  const decide = useRef<() => void>(() => {});
  decide.current = () => {
    const sec = el.current, mod = sec?.closest("[data-mod]") ?? sec, side = sec?.closest(".side");
    if (!sec || !mod || !side) { setRoom(true); return; }   // not in 此刻's side column: nothing to keep room for
    let h = size?.key === key ? size.h : null;
    if (!sec.hidden) { h = mod.getBoundingClientRect().height; if (size?.key !== key || size.h !== h) setSize({ key, h }); }
    if (h === null) return;
    setRoom(othersMin(side, mod) + h <= side.getBoundingClientRect().height + 0.5);
  };
  useLayoutEffect(() => decide.current());
  useLayoutEffect(() => {
    const side = el.current?.closest(".side");
    if (!side || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(() => decide.current());
    for (const x of [side, ...side.children, ...side.querySelectorAll(".dep>*, .plan-rows")]) ro.observe(x);
    return () => ro.disconnect();
  }, []);
  // before the first answer the row count is unknown: deciding then (a title-only board fits more often) would show
  // the title and take it away again when the rows land; an answer with no valid rows has nothing to show either: a
  // title-only board carries no information (设计 §7「高度」)
  // `data-empty`: hidden for want of rows, not of room; only then may v2.css fold a side column it was alone in (O4
  // review LOW-2). Folding it for want of room would zero the side the room is measured against: stuck hidden.
  const empty = rows.length === 0;   // no answer yet (or none that worked), or none with a valid row
  if (empty || (!room && !measuring)) return <section className="now-up" ref={el} hidden data-empty={empty || undefined} />;
  return (
    <section className="now-up" ref={el}>
      <div className="sec"><Led ui size={12} tier={2} fit text={t(lang, "now.uptime.title")} /></div>
      <div className="now-up-g">
        {rows.map((r) => <UptimeRow key={r.name} r={r} />)}
      </div>
    </section>
  );
}

/** What the side column's other blocks need with one row of each list kept: their heights now, with the 今日安排 rows
 *  box at one row (or its rows' whole height, when less) and the 还有 N 条 line that keeping one row would bring. The
 *  same whether the board shows or not (the box is the only block that gives way), so the decision cannot flip-flop. */
function othersMin(side: Element, mod: Element): number {
  let h = 0;
  for (const c of side.children) if (c !== mod) h += c.getBoundingClientRect().height;
  // .dep shrinks below its content when nothing inside it gives way (表 with 今日安排 hidden): count its content (its
  // blocks, its padding and border), or a shown board would be measured as fitting by the very squeeze it causes
  // (O4 review LOW-1)
  const dep = side.querySelector(":scope>.dep");
  if (dep) {
    const cs = getComputedStyle(dep), px = (v: string) => parseFloat(v) || 0;
    const content = [...dep.children].reduce((k, c) => k + c.getBoundingClientRect().height, 0)
      + px(cs.paddingTop) + px(cs.paddingBottom) + px(cs.borderTopWidth) + px(cs.borderBottomWidth);
    h += Math.max(0, content - dep.getBoundingClientRect().height);
  }
  const box = side.querySelector(".plan-rows");
  if (box) {
    const rs = [...box.querySelectorAll(":scope>.row")], rowH = rs[0]?.getBoundingClientRect().height ?? 0;
    const natural = rs.reduce((k, r) => k + r.getBoundingClientRect().height, 0);
    h += Math.min(natural, rowH) - box.getBoundingClientRect().height;
    const items = rs.filter((r) => !r.classList.contains("empty")).length;
    if (items > 1 && !box.parentElement?.querySelector(":scope>.row.more")) h += rowH;
  }
  return h;
}

function UptimeRow({ r }: { r: MachineRuns }) {
  const omote = useWorld() === "omote";
  // the newest slot's flash, 1 → 0 while it lasts (a ref: the frames repaint the canvas themselves)
  const flash = useRef(0), seen = useRef<string | null | undefined>(undefined), raf = useRef(0);
  const repaint = useRef<(() => void) | null>(null);
  const cv = useCanvas((x, w, h, offX, offY) => {
    const paint = () => drawRow(x, r.hours, w, h, offX, offY, omote, flash.current);
    repaint.current = paint;
    paint();
  }, [r.hours, omote], undefined, { dataDeps: [r.hours] });
  useEffect(() => {
    const was = seen.current;
    seen.current = r.last_run_at;
    if (was === undefined || was === r.last_run_at) return;
    if (answerJustSkipped() || reduced() || degrade() >= 3) return;
    cancelAnimationFrame(raf.current);
    const ms = d(DUR.glow), t0 = performance.now();
    const step = () => {
      const el = reduced() ? ms : performance.now() - t0;   // the 动效 switch turned on mid-flash: the end, now
      flash.current = glowLevel(el, ms);
      repaint.current?.();
      raf.current = el < ms ? requestAnimationFrame(step) : 0;
    };
    raf.current = requestAnimationFrame(step);
  }, [r.last_run_at]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  return (
    <>
      <Led tier={2} fit text={machineLabel(r.name)} />
      <canvas ref={cv} className="now-up-cv" aria-hidden="true" />
    </>
  );
}

/** 24 slots across the row, oldest first. 里: each slot a SLOT_DOTS × ROW_DOTS patch on the page lattice (lit green or
 *  an unlit dot); 表: a solid cell. The newest slot, when lit, is brightened by `k` (the flash). */
function drawRow(x: CanvasRenderingContext2D, hours: boolean[], w: number, h: number, offX: number, offY: number, omote: boolean, k: number): void {
  x.clearRect(0, 0, w, h);
  const n = hours.length || 24, sw = w / n;
  hours.forEach((on, i) => {
    const hot = i === n - 1 && k > 0;
    if (omote) {
      x.fillStyle = on ? (hot ? brighten(OMOTE_ON, k) : OMOTE_ON) : OMOTE_OFF;
      x.fillRect(Math.round(i * sw) + 1, 2, Math.max(1, Math.round(sw) - 2), h - 4);
      return;
    }
    const P = PITCH, i0 = Math.ceil((i * sw - offX) / P), j0 = Math.max(0, Math.floor((h / 2 - offY) / P) - 1);
    for (let jj = 0; jj < ROW_DOTS; jj++) for (let ii = 0; ii < SLOT_DOTS; ii++) {
      const px = offX + (i0 + ii) * P + P / 2, py = offY + (j0 + jj) * P + P / 2;
      if (on) lit(x, px, py, P * 0.4, hot ? brighten(C.GREEN, k) : C.GREEN, 0.4);
      else disc(x, px, py, P * 0.3, URA_OFF);
    }
  });
}
