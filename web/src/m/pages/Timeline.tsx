// web/src/m/pages/Timeline.tsx
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useDashboard, useTasks, useTimeline } from "../../api/queries";
import type { Session, TimelineDay } from "../../api/types";
import { todayJst, weekOfDate } from "../../lib/jst";
import { compactCount } from "../../lib/format";
import { fmtHm, fmtMoney } from "../../i18n/format";
import { t } from "../../i18n/t";
import { replaceHash } from "../../route";
import { useV2 } from "../../ui/context";
import { machineLabel } from "../../ui/machine";
import { BADGE_H, TaskBadge } from "../../ui/TaskBadge";
import { daySwapIntent, useDaySwap } from "../anim/day";
import { hmClock, stepDay } from "../format";
import { mHref, type MRoute } from "../route";
import { DayNav } from "../ui/DayNav";
import { Seg } from "../ui/Seg";
import { Empty, ErrorState, Loading } from "../ui/State";
import { useSwipe } from "../ui/swipe";
import { SessionSheet } from "./SessionSheet";
import { rangeDates } from "./statsRange";
import { costText, dailyOf, dayShare, hasUsage, sessionUsage } from "./usage";

/** 时间线 (spec §5): one Tokyo day of sessions, read-only; ‹ › and swipes change the day (never past today). */
export function Timeline({ route }: { route: MRoute }) {
  const { lang } = useV2();
  const today = todayJst();
  const date = route.param && route.param <= today ? route.param : today;
  const tl = useTimeline(weekOfDate(date), false);
  const tasks = useTasks();
  // the day's tokens / cost: the Sun–Sat week's dashboard, the same query key as 此刻 and 统计「本周」(PLAN D7)
  const wk = rangeDates("week", date);
  const dash = useDashboard(wk.from, wk.to);
  const [open, setOpen] = useState<Session | null>(null);
  const href = (d: string, un: boolean) => mHref("tl", d === today ? null : d, un ? { un: "1" } : undefined);
  const go = (d: 1 | -1) => { const n = stepDay(date, d, undefined, today); if (!n) return; daySwapIntent(d); replaceHash(href(n, route.unlinked)); };
  const swipe = useSwipe(go);
  const titles = useMemo(() => new Map((tasks.data ?? []).map((x) => [x.id, x.title])), [tasks.data]);
  const title = (s: Session) => (s.task_id ? titles.get(s.task_id) ?? s.task_id : t(lang, "m.unlinked"));

  // A week not loaded yet: useTimeline keeps the last week as placeholder data, which has no row for this day — so the
  // last day shown stays on screen (marked 更新中, inert) instead of a skeleton or a false "no sessions" (设计 §6.1).
  const ready = tl.data !== undefined;
  const stale = ready && tl.isPlaceholderData;
  // the day in render when it is fresh; the ref (written after the commit, never in render) only stands in while stale
  const shown = useRef<TimelineDay | undefined>(undefined);
  const fresh = ready && !stale ? tl.data!.days.find((d) => d.date === date) : undefined;
  const day = !ready ? undefined : stale ? shown.current : fresh;
  useLayoutEffect(() => { if (ready && !stale) shown.current = fresh; });
  // MD (设计 §6.2): the new day's rows come in from the side the day was turned to
  const stack = useRef<HTMLDivElement>(null);
  useDaySwap(stack, date, ready && !stale);
  const all = [...(day?.sessions ?? [])].sort((a, b) => a.started_at.localeCompare(b.started_at));
  const list = route.unlinked ? all.filter((s) => s.task_id === null) : all;
  const sub = stale ? t(lang, "tl.updating") : day ? t(lang, "m.tl.sub", { n: all.length, w: hmClock(day.wall_minutes ?? day.minutes), s: hmClock(day.minutes) }) : "";
  // for the day on screen (a kept day while the next loads); nothing while the week's dashboard is not here for it
  const onScreen = !ready ? undefined : stale ? day?.date : date;
  const du = onScreen && dash.data && !dash.isPlaceholderData ? dailyOf(dash.data)?.get(onScreen) : undefined;
  const useLine = du ? t(lang, "m.tl.usage", hasUsage(du) ? { k: compactCount(du.tokens), c: costText({ usd: du.cost, partial: du.partial }, lang) } : { k: "--", c: "--" }) : "";
  // a row's tokens / cost are its share of the day, as its minutes are
  const rowUse = (s: Session) => {
    const u = sessionUsage(s);
    if (!u || (u.tokens === 0 && u.cost === null)) return null;
    const c = dayShare(u.cost, s);
    return `${compactCount(dayShare(u.tokens, s) ?? 0)}${c !== null ? ` · ${fmtMoney(c, lang)}${u.partial ? "+" : ""}` : ""}`;
  };

  let body;
  if (tl.error && !ready) body = <ErrorState error={tl.error} onRetry={() => void tl.refetch()} />;
  // kept placeholder but no day of it ever shown: nothing true to keep on screen — the skeleton, not a false empty
  else if (!ready || (stale && !day)) body = <Loading rows={5} />;
  else body = (
    // keyed by the day shown, not the address: a day kept while the next one loads stays the same nodes (a swipe's
    // return glide on them is not cut by a remount)
    <section key={day?.date ?? date} className="m-grp" style={{ marginTop: 12 }} inert={stale}>
      {list.length === 0 ? <Empty>{t(lang, route.unlinked ? "m.tl.emptyUnlinked" : "m.tl.empty")}</Empty> : list.map((s) => { const ru = rowUse(s); return (
        <button key={s.id} type="button" className="m-row" onClick={() => setOpen(s)}>
          <span className="m-time">{fmtHm(s.started_at)}</span>
          {s.task_id && <TaskBadge id={s.task_id} height={BADGE_H.mRow} />}
          <span className="m-col"><span className="m-t1">{title(s)}</span><span className="m-t2">{s.summary_effective}</span>
            <span className="m-t3"><span>{machineLabel(s.machine)}</span>{ru && <span className="m-sn">{ru}</span>}</span></span>
          <span className="m-side">{t(lang, "m.min", { n: Math.round(s.minutes_on_day ?? s.minutes_effective) })}</span>
        </button>
      ); })}
    </section>
  );

  return (
    <div ref={stack} className="m-stack" {...swipe}>
      <DayNav date={date} today={today} max={today} onGo={go} sub={sub} use={useLine} />
      <Seg label={t(lang, "m.tl.filter")} value={route.unlinked ? "un" : "all"}
        options={[["all", t(lang, "m.tl.all")], ["un", t(lang, "m.tl.unlinkedOnly")]]}
        onChange={(v) => replaceHash(href(date, v === "un"))} />
      {body}
      {open && <SessionSheet s={open} dayMinutes={open.minutes_on_day ?? undefined} title={title(open)} onClose={() => setOpen(null)} />}
    </div>
  );
}
