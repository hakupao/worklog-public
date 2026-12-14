import { useId, useLayoutEffect, useMemo, useRef, type CSSProperties } from "react";
import { makeCalendar } from "../../cal/calendar";
import { t } from "../../i18n/t";
import { todayJst } from "../../lib/jst";
import { swapIn } from "../../motion/swap";
import { addDays, weekdayOfDate } from "../../predict/dates";
import { useV2 } from "../context";
import { URA_KIND } from "../palette";
import { ActionBar, OvBtn } from "./parts";

const pad = (n: number) => String(n).padStart(2, "0");
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();   // m: 1..12

/** Strict "YYYY-MM-DD" (1–2 digit month / day accepted, 4-digit year required): a real calendar date, zero-padded
 *  back; anything else (2026-02-29, 2026-13-40, "") is null. Never through `new Date(text)`, whose parse is lenient
 *  and time-zone bound. */
export function parseYmd(s: string): string | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s.trim());
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > daysIn(y, mo)) return null;
  return `${m[1]}-${pad(mo)}-${pad(d)}`;
}

/** The same day in month `ym` ("YYYY-MM"), clamped to that month's end (01-31 → 02-28). */
export function inMonth(date: string, ym: string): string {
  const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  return `${ym}-${pad(Math.min(Number(date.slice(8, 10)), daysIn(y, m)))}`;
}
const shiftMonth = (ym: string, n: number) => {
  const i = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n;
  return `${Math.floor(i / 12)}-${pad((i % 12) + 1)}`;
};

/** The panel's keys: ←→ a day, ↑↓ a week, PageUp/PageDown a month (same day, clamped); null = not a move key. */
export function stepDate(date: string, key: string): string | null {
  switch (key) {
    case "ArrowLeft": return addDays(date, -1);
    case "ArrowRight": return addDays(date, 1);
    case "ArrowUp": return addDays(date, -7);
    case "ArrowDown": return addDays(date, 7);
    case "PageUp": return inMonth(date, shiftMonth(date.slice(0, 7), -1));
    case "PageDown": return inMonth(date, shiftMonth(date.slice(0, 7), 1));
    default: return null;
  }
}

export interface DatePanelProps {
  value: string | null; month: string /* "YYYY-MM" */; onPick: (d: string | null) => void;
  onMonth: (m: string) => void; min?: string; max?: string; clearable?: boolean;
  /** the keyboard's day (DateField drives it from its input: focus never enters the panel) */
  active?: string | null;
  /** cell ids are `${idBase}-${date}` (DateField's aria-activedescendant) */
  idBase?: string;
}

/** The month grid of DateField (spec §2.4; mockup ③ of b-family): Sunday first, six fixed rows (the panel never
 *  changes height while paging), the other months' days muted. A day's kind (祝日 / 長期休暇 / weekend) comes from the
 *  same calendar the 此刻 month grid uses (makeCalendar(prefs.cal)), coloured as there: 里 URA_KIND, 表 the .k-* hues.
 *  Today: a 2px underline in the accent. The panel never takes focus; its presses are the field's to keep. */
export function DatePanel(p: DatePanelProps) {
  const { prefs, lang } = useV2();
  const own = useId(), base = p.idBase ?? own;
  const cal = useMemo(() => makeCalendar(prefs.cal), [prefs.cal]);
  const today = todayJst();
  const first = `${p.month}-01`;
  const start = addDays(first, -(weekdayOfDate(first) % 7));         // the Sunday on or before the 1st
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const off = (d: string) => (p.min !== undefined && d < p.min) || (p.max !== undefined && d > p.max);
  const dow = [...t(lang, "df.dow")];
  const [y, m] = [p.month.slice(0, 4), p.month.slice(5, 7)];
  // 里's kind colours from the one palette (the canvas calendar's), read by ov.css
  const vars = { "--dp-ura-ho": URA_KIND.holiday, "--dp-ura-br": URA_KIND.break, "--dp-ura-we": URA_KIND.weekend } as CSSProperties;
  // another month (‹ ›, PageUp / PageDown, a typed date): the day grid swaps in from that side (motion §9). Not a
  // page-data swap, so no swap intent; the world only matters for dir 0, which this never is.
  const grid = useRef<HTMLDivElement>(null), shown = useRef(p.month);
  useLayoutEffect(() => {
    const was = shown.current;
    shown.current = p.month;
    if (was !== p.month && grid.current) swapIn(grid.current, "omote", p.month > was ? 1 : -1);
  }, [p.month]);
  return (
    <div className="dp" style={vars}>
      <div className="dp-hd">
        <button type="button" className="nav" tabIndex={-1} aria-label={t(lang, "df.prev")} onClick={() => p.onMonth(shiftMonth(p.month, -1))}>‹</button>
        <span className="mo" aria-live="polite">{`${y} · ${m}`}</span>
        <button type="button" className="nav" tabIndex={-1} aria-label={t(lang, "df.next")} onClick={() => p.onMonth(shiftMonth(p.month, 1))}>›</button>
      </div>
      <div ref={grid} role="grid" className="dp-g" aria-label={`${y}-${m}`}>
        <div role="row" className="dp-r">
          {dow.map((c, i) => <span key={i} role="columnheader" className={i === 0 || i === 6 ? "we" : undefined}>{c}</span>)}
        </div>
        {Array.from({ length: 6 }, (_, r) => (
          <div key={r} role="row" className="dp-r">
            {days.slice(r * 7, r * 7 + 7).map((d) => {
              const kind = cal.kindOf(d), dis = off(d);
              return (
                <span key={d} id={`${base}-${d}`} role="gridcell" data-date={d} data-kind={kind ?? undefined}
                  data-out={d.slice(0, 7) !== p.month ? "" : undefined} aria-selected={d === p.value}
                  aria-current={d === today ? "date" : undefined} aria-disabled={dis || undefined}
                  className={d === p.active ? "on" : undefined} title={cal.holidayName(d, lang) ?? undefined}
                  onClick={() => { if (!dis) p.onPick(d); }}>{Number(d.slice(8, 10))}</span>
              );
            })}
          </div>
        ))}
      </div>
      <ActionBar>
        <OvBtn onClick={() => { if (!off(today)) p.onPick(today); }} disabled={off(today)}>{t(lang, "df.today")}</OvBtn>
        {p.clearable && <OvBtn onClick={() => p.onPick(null)}>{t(lang, "df.clear")}</OvBtn>}
      </ActionBar>
    </div>
  );
}
