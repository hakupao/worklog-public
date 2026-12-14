import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DayPlanItem } from "../../api/types";
import { t } from "../../i18n/t";
import { useV2 } from "../../ui/context";
import { d, DUR, EASE, LIMIT } from "../../motion/tokens";
import { BADGE_H, TaskBadges } from "../../ui/TaskBadge";
import { reducedMotion } from "../motion";

const MARK: Record<DayPlanItem["final_status"], string> = { done: "[x]", partial: "[~]", none: "[ ]" };

/** One day-plan item: its status mark [x] / [~] / [ ] (a button when `onToggle` is given) and its text (a button when `onOpen` is
 *  given). The sub-line is the goal (`detail`) if any, else the model's note on it. */
export function PlanRow({ item, onToggle, onOpen }: { item: DayPlanItem; onToggle?: () => unknown; onOpen?: () => void }) {
  const { lang } = useV2();
  // MP2 (设计 §6.6): a tap shows its tick at once — UI only, the write and its refetch are unchanged — until the row's
  // data changes, or LIMIT.optimistic if it never does (a failed or dropped write); the mark fades in when it changes
  const [opt, setOpt] = useState<DayPlanItem["final_status"] | null>(null);
  useEffect(() => { setOpt(null); }, [item.updated_at, item.final_status]);
  useEffect(() => {
    if (opt === null) return;
    const id = setTimeout(() => setOpt(null), LIMIT.optimistic);
    return () => clearTimeout(id);
  }, [opt]);
  const st = opt ?? item.final_status;
  const mark = useRef<HTMLSpanElement>(null), seen = useRef(st);
  useLayoutEffect(() => {
    if (seen.current === st) return;
    seen.current = st;
    const el = mark.current;
    if (el && !reducedMotion() && typeof el.animate === "function") el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: d(DUR.tap), easing: EASE.out });
  }, [st]);
  // the same target the write will pick (planActions.toggle: done ↔ not done)
  // A write that gives up (the queue reports the error and answers undefined; a throw is taken the same way) takes
  // back the tick it set at once; a later owner's tick is not touched (the token, bumped by owning taps only)
  const token = useRef(0);
  const tap = onToggle && (() => {
    const mine = opt === null;
    if (mine) setOpt(item.final_status === "done" ? "none" : "done");
    // only the tap that set the tick takes a turn: a dropped tap in between must not disarm its revert
    const me = mine ? ++token.current : -1, back = () => { if (mine && token.current === me) setOpt(null); };
    void Promise.resolve(onToggle()).then((r) => { if (r === undefined) back(); }, back);
  });
  const box = <span ref={mark} className={`m-x ${st}`} aria-hidden="true">{MARK[st]}</span>;
  const ai = item.manual_status === null && item.ai_status !== null && item.ai_status !== "none";
  const sub = item.detail ? t(lang, "m.plan.goal", { t: item.detail }) : item.ai_note ?? item.ai_progress ?? "";
  const text = <><span className={`m-t1${ai ? " m-t1-ai" : ""}`}>{ai ? <span className="m-tt">{item.text}</span> : item.text}{ai && <span className="m-ai">{t(lang, "m.plan.aiTag")}</span>}</span>{sub && <span className="m-t2">{sub}</span>}</>;
  return (
    <div className="m-row">
      {tap
        ? <button type="button" className="m-status" aria-label={t(lang, "m.plan.toggle")} aria-pressed={st === "done"} onClick={tap}>{box}</button>
        : <span className="m-status">{box}</span>}
      {item.tasks.length > 0 && <TaskBadges ids={item.tasks.map((r) => r.id)} height={BADGE_H.mRow} />}
      {onOpen ? <button type="button" className="m-col m-open" onClick={onOpen}>{text}</button> : <span className="m-col">{text}</span>}
    </div>
  );
}
