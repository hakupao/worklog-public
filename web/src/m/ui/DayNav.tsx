import type { ReactNode } from "react";
import { t } from "../../i18n/t";
import { useV2 } from "../../ui/context";
import { dayTitle, stepDay } from "../format";

/** `use`: an optional second line under `sub` (时间线's day usage); given at all, it keeps its height while empty. */
export function DayNav({ date, today, min, max, onGo, sub, use }: {
  date: string; today: string; min?: string; max?: string; onGo: (dir: 1 | -1) => void; sub: ReactNode; use?: string;
}) {
  const { lang } = useV2();
  return (
    <div className="m-daynav">
      <button type="button" className="m-arr" aria-label={t(lang, "m.day.prev")} disabled={stepDay(date, -1, min, max) === null} onClick={() => onGo(-1)}>‹</button>
      <div className="m-day"><b>{dayTitle(date, today, lang)}</b><span>{sub}</span>{use !== undefined && <span className="m-day-use">{use || "\u00a0"}</span>}</div>
      <button type="button" className="m-arr" aria-label={t(lang, "m.day.next")} disabled={stepDay(date, 1, min, max) === null} onClick={() => onGo(1)}>›</button>
    </div>
  );
}
