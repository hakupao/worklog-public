import { useQueries } from "@tanstack/react-query";
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { api } from "../../api/client";
import { keys, useDashboard } from "../../api/queries";
import { jstDateOf, todayJst } from "../../lib/jst";
import { compactCount } from "../../lib/format";
import { fmtHm, fmtMoney } from "../../i18n/format";
import { t } from "../../i18n/t";
import { mdOf } from "../../predict/time";
import { replaceHash } from "../../route";
import { machineLabel } from "../../ui/machine";
import { useV2 } from "../../ui/context";
import { daySwapIntent, useDaySwap } from "../anim/day";
import { hours1, LOCALE } from "../format";
import { mHref, type MRoute, type StatsRange } from "../route";
import { DotBar, DotCol, DotNum } from "../ui/dots";
import { Seg } from "../ui/Seg";
import { ErrorState, Loading } from "../ui/State";
import { datesOf, rangeDates, topTasks, weeksOf } from "./statsRange";
import { AGENT_NAME, costText, dailyOf, groupRows, hasUsage, modelRows, requesterCostRows, topSessionRows } from "./usage";

const RANGES: [StatsRange, "m.day.today" | "m.st.week" | "m.st.month"][] = [["today", "m.day.today"], ["week", "m.st.week"], ["month", "m.st.month"]];
type Metric = "wall" | "tokens" | "cost";
const METRICS: [Metric, "m.st.mWall" | "m.st.tokens" | "m.st.cost"][] = [["wall", "m.st.mWall"], ["tokens", "m.st.tokens"], ["cost", "m.st.cost"]];

/** 统计 (spec §5): 工作时间 from the timeline's wall minutes, 累计 / tokens / cost / by-task from /api/dashboard; days cut at 0:00. */
export function Stats({ route }: { route: MRoute }) {
  const { lang } = useV2();
  const today = todayJst();
  const { from, to } = rangeDates(route.range, today);
  const weeks = weeksOf(from, to);
  const tls = useQueries({ queries: weeks.map((w) => ({ queryKey: keys.timeline(w, false), queryFn: () => api.timeline(w, false) })) });
  const dash = useDashboard(from, to);
  // The tapped day column; keyed by range so a range change clears it.
  const [picked, setPicked] = useState<{ range: StatsRange; date: string } | null>(null);
  // what the day columns draw; kept across range changes (PLAN §4)
  const [metric, setMetric] = useState<Metric>("wall");
  const h = t(lang, "m.unit.h");

  const failed = dash.error ?? tls.find((q) => q.error)?.error;
  const ready = dash.data !== undefined && !dash.isPlaceholderData && tls.every((q) => q.data !== undefined);
  const chips = (
    <Seg remember label={t(lang, "m.st.range")} value={route.range} options={RANGES.map(([r, k]) => [r, t(lang, k)])}
      onChange={(r) => { setPicked(null); if (r !== route.range) daySwapIntent(0); replaceHash(mHref("stats", null, r === "week" ? undefined : { range: r })); }} />
  );
  // A range not loaded yet keeps the last range's whole view (its own range, days and dashboard — never old weeks
  // mixed with new dates), marked 更新中, instead of the skeleton (设计 §6.1). The view in render when it is fresh; the
  // ref (written after the commit, never in render: a render React throws away must not become the kept view) only
  // stands in while the next range loads.
  type View = { range: StatsRange; days: { date: string; wall: number }[]; dash: NonNullable<typeof dash.data> };
  const shown = useRef<View | null>(null);
  let fresh: View | null = null;
  if (ready) {
    const byDate = new Map(tls.flatMap((q) => q.data?.days ?? []).map((d) => [d.date, d]));
    fresh = { range: route.range, dash: dash.data!, days: datesOf(from, to).map((date) => { const d = byDate.get(date); return { date, wall: d ? d.wall_minutes ?? d.minutes : 0 }; }) };
  }
  const view = fresh ?? shown.current;
  useLayoutEffect(() => { if (fresh) shown.current = fresh; });
  // read from the view, not the route: while a new range loads, the kept range's own selection stays shown
  const sel = picked && view && picked.range === view.range ? picked.date : null;
  // MD (设计 §6.2): a new range's content comes in with the world's dir-0 entrance
  const stack = useRef<HTMLDivElement>(null);
  useDaySwap(stack, view?.range ?? route.range, ready);
  if (failed && !ready) return <div className="m-stack">{chips}<ErrorState error={failed} onRetry={() => { void dash.refetch(); tls.forEach((q) => void q.refetch()); }} /></div>;
  if (!view) return <div className="m-stack">{chips}<Loading rows={5} /></div>;
  const stale = !ready;

  const { range, days } = view;
  const wall = days.reduce((s, d) => s + d.wall, 0);
  const o = view.dash.overview;
  const unlinked = view.dash.time.unlinked_minutes;
  const tasks = topTasks(view.dash.time.by_task.map((x) => ({ title: x.title, minutes: x.minutes })), 5, t(lang, "m.st.other"));
  const top = Math.max(1, ...tasks.map((x) => x.minutes)), mx = Math.max(1, ...days.map((d) => d.wall));
  const weekday = new Intl.DateTimeFormat(LOCALE[lang], { weekday: "narrow", timeZone: "UTC" });
  const colLabel = (date: string, i: number) => (range === "week" ? weekday.format(new Date(`${date}T00:00:00Z`)) : i % 5 === 0 || date === today ? String(Number(date.slice(8))) : "");
  const selDay = days.find((d) => d.date === sel);
  // tokens / cost per day from ai.daily (the overview's own split, so the rows add up to the figures above); hours stay
  // the timeline's wall minutes, the same as the columns. No series (old server): the switch and those cells go.
  const daily = dailyOf(view.dash);
  const use = (date: string) => { const u = daily?.get(date); return hasUsage(u) ? u : undefined; };
  const shownMetric: Metric = daily ? metric : "wall";
  const colValue = (d: { date: string; wall: number }) => (shownMetric === "wall" ? d.wall : shownMetric === "tokens" ? use(d.date)?.tokens ?? 0 : use(d.date)?.cost ?? 0);
  const colMax = Math.max(1e-9, ...days.map(colValue));
  const tokText = (date: string) => { const u = use(date); return u ? compactCount(u.tokens) : "--"; };
  const costOf = (date: string) => { const u = use(date); return costText(u ? { usd: u.cost, partial: u.partial } : null, lang); };
  const dayRows = days.filter((d) => d.date <= today);
  const wdShort = new Intl.DateTimeFormat(LOCALE[lang], { weekday: "short", timeZone: "UTC" });
  const models = modelRows(view.dash).slice(0, 8);
  const machines = groupRows(view.dash, "by_machine"), agents = groupRows(view.dash, "by_agent");
  const reqs = requesterCostRows(view.dash), tops = topSessionRows(view.dash, 5);

  const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
  const groupSide = (x: { sessions: number; minutes: number; cost: Parameters<typeof costText>[0] }) => `${t(lang, "m.st.group", { n: x.sessions, h: `${hours1(x.minutes)}${h}` })} · ${costText(x.cost, lang)}`;

  return (
    <div ref={stack} className="m-stack" key={range}>
      {chips}
      {stale && <p className="m-note" role="status">{t(lang, "tl.updating")}</p>}
      <section className="m-grp">
        <div className="m-big">
          <div><span className="m-lab">{t(lang, "m.st.wall")}</span><DotNum text={hours1(wall)} unit={h} /></div>
          <div><span className="m-lab">{t(lang, "m.now.sum")}</span><DotNum text={hours1(o.minutes)} unit={h} /></div>
        </div>
        <div className="m-mid">
          <div><span className="m-lab">{t(lang, "m.st.tokens")}</span><span className="m-v">{compactCount(o.tokens)}</span></div>
          <div><span className="m-lab">{t(lang, "m.st.cost")}</span><span className="m-v">{fmtMoney(o.cost_usd, lang)}{o.cost_partial ? "+" : ""}</span></div>
        </div>
      </section>
      {o.cost_partial && <p className="m-note">{t(lang, "m.st.partial")}</p>}
      {range !== "today" && <>
        <div className="m-cap m-capseg"><h2>{t(lang, "m.st.daily")}</h2>
          {daily && <Seg label={t(lang, "m.st.metric")} value={metric} options={METRICS.map(([m, k]) => [m, t(lang, k)])} onChange={setMetric} />}</div>
        <section className="m-grp" inert={stale}>
          <div className="m-cols">
            {days.map((d, i) => (
              <button key={d.date} type="button" aria-label={md(d.date)} aria-pressed={d.date === sel} className={d.date === today ? "today" : undefined}
                onClick={() => setPicked(d.date === sel ? null : { range, date: d.date })}>
                <DotCol value={colValue(d)} max={shownMetric === "wall" ? mx : colMax} today={d.date === today} />
                <span>{colLabel(d.date, i)}</span>
              </button>
            ))}
          </div>
          <p className="m-pick">{selDay ? `${md(selDay.date)} · ${hours1(selDay.wall)}${h}${daily ? ` · ${tokText(selDay.date)} · ${costOf(selDay.date)}` : ""}` : " "}</p>
        </section>
        <section className="m-grp m-dls" inert={stale}>
          {dayRows.map((d) => (
            <a key={d.date} className="m-row m-dl" href={mHref("tl", d.date)}>
              <span className="m-num"><span className="m-sn">{md(d.date)}</span> {wdShort.format(new Date(`${d.date}T00:00:00Z`))}</span>
              <span className="m-num m-sn">{hours1(d.wall)}{h}</span>
              <span className="m-num m-sn">{tokText(d.date)}</span>
              <span className="m-num m-sn">{costOf(d.date)}</span>
            </a>
          ))}
        </section>
      </>}
      <h2 className="m-cap"><span>{t(lang, "m.st.byTask")}</span></h2>
      <section className="m-grp" inert={stale}>
        {tasks.map((x, i) => (
          <div key={`${x.title}-${i}`} className="m-rk"><span>{x.title}</span><span className="m-side">{hours1(x.minutes)}{h}</span><DotBar value={x.minutes} max={top} /></div>
        ))}
        {unlinked > 0 && (
          <div className="m-rk un"><span>{t(lang, "m.unlinked")}</span><span className="m-side">{hours1(unlinked)}{h}</span></div>
        )}
      </section>
      {models.length > 0 && <>
        <h2 className="m-cap"><span>{t(lang, "m.st.byModel")}</span></h2>
        <section className="m-grp" inert={stale}>
          {models.map((x, i) => (
            <div key={`${x.model}-${i}`} className="m-rk"><span>{x.model}</span><span className="m-side">{compactCount(x.total)}</span><DotBar value={x.total} max={models[0].total} /></div>
          ))}
        </section>
      </>}
      {([["m.st.byMachine", machines, machineLabel], ["m.st.byAgent", agents, (a: string) => AGENT_NAME[a] ?? a]] as const).map(([k, rows, name]) => rows.length > 0 && (
        <Fragment key={k}>
          <h2 className="m-cap"><span>{t(lang, k)}</span></h2>
          <section className="m-grp" inert={stale}>
            {rows.map((x, i) => <div key={`${x.key}-${i}`} className="m-rk"><span>{name(x.key)}</span><span className="m-side">{groupSide(x)}</span></div>)}
          </section>
        </Fragment>
      ))}
      {reqs.length > 0 && <>
        <h2 className="m-cap"><span>{t(lang, "m.st.byRequester")}</span></h2>
        <section className="m-grp" inert={stale}>
          {reqs.map((x, i) => <div key={`${x.requester}-${i}`} className="m-rk"><span>{x.requester}</span><span className="m-side">{hours1(x.minutes)}{h} · {costText(x.cost, lang)}</span></div>)}
        </section>
      </>}
      {tops.length > 0 && <>
        <h2 className="m-cap"><span>{t(lang, "m.st.topSessions")}</span></h2>
        <section className="m-grp" inert={stale}>
          {tops.map((x, i) => (
            <a key={`${x.id}-${i}`} className="m-row" href={mHref("tl", jstDateOf(x.startedAt))}>
              <span className="m-time wide">{mdOf(jstDateOf(x.startedAt))} {fmtHm(x.startedAt)}</span>
              <span className="m-col m-t1">{x.summary}</span>
              <span className="m-side">{compactCount(x.tokens)}<br />{fmtMoney(x.usd, lang)}</span>
            </a>
          ))}
        </section>
      </>}
      <p className="m-note m-center">{t(lang, "m.st.sessions", { n: o.sessions })}</p>
    </div>
  );
}
