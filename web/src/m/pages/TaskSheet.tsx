import { useTask } from "../../api/queries";
import { jstDateOf } from "../../lib/jst";
import { compactCount } from "../../lib/format";
import { sumTokens } from "../../lib/tokens";
import { fmtHm, fmtMoney } from "../../i18n/format";
import type { StrKey } from "../../i18n/strings";
import { t } from "../../i18n/t";
import { mdOf } from "../../predict/time";
import { useV2 } from "../../ui/context";
import { OvRow, OvRows } from "../../ui/ov/parts";
import { BADGE_H, TaskBadge } from "../../ui/TaskBadge";
import { hours1 } from "../format";
import { Sheet } from "../ui/Sheet";
import { ErrorState, Loading } from "../ui/State";
import { sessionUsage } from "./usage";

const baseName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

/** A 案件, read-only: requester, status, total, the ten latest sessions, its deliverables (hand-picked + accepted automatic). */
export function TaskSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { lang } = useV2();
  const d = useTask(id);
  const task = d.data?.task;
  // hidden sessions count for nothing: not for hours, not for tokens or cost (the desktop TaskDrawer's rule, PLAN D8)
  const tok = sumTokens((d.data?.sessions ?? []).filter((s) => s.hidden !== 1));
  const rowCost = (s: Parameters<typeof sessionUsage>[0]) => { const u = sessionUsage(s); return u && u.cost !== null ? `${fmtMoney(u.cost, lang)}${u.partial ? "+" : ""}` : null; };
  const recent = [...(d.data?.sessions ?? [])].filter((s) => !s.hidden).sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, 10);
  const outs = [...new Set([...(task?.deliverables ?? []), ...(d.data?.auto_deliverables ?? []).filter((x) => x.verdict === "in").map((x) => x.title ?? baseName(x.key))])];
  return (
    <Sheet title={task?.title ?? id} onClose={onClose}>
      {d.error && !d.data ? <ErrorState error={d.error} onRetry={() => void d.refetch()} /> : !d.data || !task ? <Loading rows={3} /> : <>
        <div className="m-hero"><TaskBadge id={id} height={BADGE_H.mSheet} /></div>
        <OvRows>
          <OvRow label={t(lang, "m.tasks.requester")}>{task.requester}</OvRow>
          <OvRow label={t(lang, "m.tasks.status")}>{t(lang, `m.tasks.st.${task.status}` as StrKey)}</OvRow>
          <OvRow label={t(lang, "m.tasks.total")}><span className="m-sn">{hours1(d.data.total_minutes)}{t(lang, "m.unit.h")}</span></OvRow>
          {tok.collected > 0 && <>
            <OvRow label={t(lang, "m.tasks.tokens")}><span className="m-sn">{compactCount(tok.tokens)}</span></OvRow>
            <OvRow label={t(lang, "m.tasks.cost")}>{tok.cost === null ? t(lang, "m.sess.unpriced") : <span className="m-sn m-wrap">{fmtMoney(tok.cost, lang)}{tok.partial ? "+" : ""}</span>}</OvRow>
          </>}
        </OvRows>
        <div className="m-field">
          <span className="m-lab">{t(lang, "m.tasks.recent")}</span>
          {recent.length === 0 ? <p className="m-note">{t(lang, "m.tasks.none")}</p> : <div className="m-grp">{recent.map((s) => (
            <div key={s.id} className="m-row">
              <span className="m-time wide">{mdOf(jstDateOf(s.started_at))} {fmtHm(s.started_at)}</span>
              <span className="m-col"><span className="m-t2">{s.summary_effective}</span></span>
              <span className="m-side">{t(lang, "m.min", { n: Math.round(s.minutes_effective) })}{rowCost(s) && <><br />{rowCost(s)}</>}</span>
            </div>
          ))}</div>}
        </div>
        <div className="m-field">
          <span className="m-lab">{t(lang, "m.tasks.deliverables")}</span>
          {outs.length === 0 ? <p className="m-note">{t(lang, "m.tasks.none")}</p> : <ul className="m-list">{outs.map((x) => <li key={x} className="m-wrap">{x}</li>)}</ul>}
        </div>
        <p className="m-note">{t(lang, "m.readonly")}</p>
      </>}
    </Sheet>
  );
}
