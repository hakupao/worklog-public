import type { Session } from "../../api/types";
import { jstDateOf } from "../../lib/jst";
import { compactCount } from "../../lib/format";
import { fmtHm, fmtMoney } from "../../i18n/format";
import { t } from "../../i18n/t";
import { mdOf } from "../../predict/time";
import { useV2 } from "../../ui/context";
import { OvRow, OvRows } from "../../ui/ov/parts";
import { machineLabel } from "../../ui/machine";
import { mHref } from "../route";
import { Sheet } from "../ui/Sheet";
import { AGENT_NAME, dayShare, sessionUsage } from "./usage";

/** A session, read-only (spec M3): when, how long, where, its tokens / cost / models, what. */
export function SessionSheet({ s, title, dayMinutes, onClose }: { s: Session; title: string; dayMinutes?: number; onClose: () => void }) {
  const { lang } = useV2();
  const u = sessionUsage(s);
  const split = dayMinutes !== undefined && Math.round(dayMinutes) !== Math.round(s.minutes_effective);
  const money = (v: number) => `${fmtMoney(v, lang)}${u?.partial ? "+" : ""}`;
  const dayCost = u && split ? dayShare(u.cost, { minutes_on_day: dayMinutes, minutes_effective: s.minutes_effective }) : null;
  const cost = !u ? "" : u.cost === null ? t(lang, "m.sess.unpriced")
    : dayCost !== null ? t(lang, "m.sess.costSplit", { d: money(dayCost), t: money(u.cost) }) : money(u.cost);
  return (
    <Sheet title={title} onClose={onClose}>
      <OvRows>
        <OvRow label={t(lang, "m.sess.time")}><span className="m-sn">{mdOf(jstDateOf(s.started_at))} {fmtHm(s.started_at)}–{fmtHm(s.ended_at)}</span></OvRow>
        <OvRow label={t(lang, "m.sess.minutes")}><span className="m-sn">{
          split
            ? t(lang, "m.sess.minutesSplit", { d: Math.round(dayMinutes), t: Math.round(s.minutes_effective) })
            : t(lang, "m.min", { n: Math.round(s.minutes_effective) })}</span></OvRow>
        <OvRow label={t(lang, "m.sess.machine")}>{machineLabel(s.machine)} · {AGENT_NAME[s.agent] ?? s.agent}</OvRow>
        <OvRow label={t(lang, "m.sess.tokens")}>{u ? <><span className="m-sn">{compactCount(u.tokens)}</span>{u.subagent > 0 && u.tokens > 0 && <> · {t(lang, "m.sess.subShare", { p: Math.round((u.subagent / u.tokens) * 100) })}</>}</> : t(lang, "m.sess.tokNone")}</OvRow>
        {u && <OvRow label={t(lang, "m.sess.cost")}><span className={u.cost === null ? "m-wrap" : "m-sn m-wrap"}>{cost}</span></OvRow>}
        {u && u.models.length > 0 && <OvRow label={t(lang, "m.sess.models")}><span className="m-wrap">{u.models.join(", ")}</span></OvRow>}
        {s.task_id && <OvRow label={t(lang, "m.sess.task")}><a className="m-link" href={mHref("tasks", s.task_id)}>{title}</a></OvRow>}
        <OvRow label={t(lang, "m.sess.summary")}><span className="m-wrap">{s.summary_effective}</span></OvRow>
      </OvRows>
      <p className="m-note">{t(lang, "m.readonly")}</p>
    </Sheet>
  );
}
