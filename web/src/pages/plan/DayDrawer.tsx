import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useLayoutFlip } from "../../motion/flip";
import { api } from "../../api/client";
import type { DayPlan, DayPlanItem, DayPlanItemPatch, DayStatus } from "../../api/types";
import { InlineEdit } from "../../components/InlineEdit";
import { toast } from "../../components/Toast";
import { jstDateOf, weekOfDate } from "../../lib/jst";
import type { StrKey } from "../../i18n/strings";
import { t, tn } from "../../i18n/t";
import { hmOf, mdOf } from "../../predict/time";
import { useV2 } from "../../ui/context";
import { PolishMark } from "../../ui/PolishMark";
import { lineColor } from "../../ui/palette";
import { Confirm } from "../../ui/ov/Confirm";
import { ActionBar, OvBtn, OvHead, OvRow, OvRows, WrapTitle } from "../../ui/ov/parts";
import { applyDelta, Chips } from "./Chips";
import type { DayRow } from "./layout";
import type { PlOpen } from "./state";
import { useChosen, useFresh, usePlanQueue, type QueueOpts } from "./write";

const STATUSES: DayStatus[] = ["done", "partial", "none"];

/** One 今日安排 item in the drawer (prototype page-plan.html renderDay, plus the old DayItem's actions; overlays B: the
 *  kind as the kicker, the editable text as the title, ruled rows, 删除 in the action bar): its text, 判定 (automatic
 *  or yours), 案件, 具体要求, order, the AI's verdict with the sessions it cites, and 删除. */
export function DayDrawer({ plan, row, failed, retry, onClose, setOpen }: {
  /** undefined while the day loads (or when it failed: `failed`). */
  plan: DayPlan | null | undefined; row: DayRow | undefined; failed: boolean; retry: () => void; onClose: () => void; setOpen: (o: PlOpen) => void;
}) {
  const { lang } = useV2();
  const it = row?.item;
  const kicker = t(lang, "pl.d.dayKind", { d: plan ? mdOf(plan.date) : "" });
  return (
    <div className="dw ov-dw pl-dw" style={{ "--lc": it?.tasks[0] ? lineColor(it.tasks[0].id) : "#ffad3a" } as CSSProperties}>
      {it && plan && row
        ? <Body kicker={kicker} plan={plan} row={row} onClose={onClose} setOpen={setOpen} />
        : <>
            <OvHead kicker={kicker} wrap onClose={onClose} />
            <div className="dw-b">
              {plan === undefined && failed
                ? <p className="mute" role="alert">{t(lang, "pl.d.loadFailed")} <button type="button" className="fb" onClick={retry}>{t(lang, "tl.retry")}</button></p>
                : <p className="mute" role="status">{t(lang, plan === undefined ? "pl.d.loading" : "pl.d.notFound")}</p>}
            </div>
          </>}
    </div>
  );
}

/** The head is drawn here, not by the drawer: the title's save goes through this body's queue (one queue per drawer). */
function Body({ kicker, plan, row, onClose, setOpen }: { kicker: string; plan: DayPlan; row: DayRow; onClose: () => void; setOpen: (o: PlOpen) => void }) {
  const { lang } = useV2();
  const queue = usePlanQueue(), fresh = useFresh();
  const it = row.item;
  // writes queue up (preflight R1); each carries the row's updated_at as of its turn (the cache), not of this render
  const save = (p: DayPlanItemPatch, o: QueueOpts = {}) => queue(() => {
    const cur = fresh.day(plan.date, it.id) ?? it;
    return api.patchDayPlanItem(it.id, cur.updated_at, p);
  }, { key: JSON.stringify(p), ...o });
  const idx = plan.items.findIndex((x) => x.id === it.id);
  // New items all start one past the last sort, so a move renumbers the whole day to its displayed order — the order
  // as it is when the move's turn comes (review A), so two quick ↓ move two places.
  const move = (dir: -1 | 1) => queue(async () => {
    const order = [...(fresh.dayItems(plan.date) ?? plan.items)];
    const i = order.findIndex((x) => x.id === it.id), j = i + dir;
    if (i < 0 || j < 0 || j >= order.length) return null;
    [order[i], order[j]] = [order[j], order[i]];
    let last: DayPlanItem | null = null;
    for (const [i, x] of order.entries()) {
      if (x.sort === i) continue;
      const cur = fresh.day(plan.date, x.id) ?? x;
      last = await api.patchDayPlanItem(x.id, cur.updated_at, { sort: i });
    }
    return last;
  });
  // §8: rows that come and go with a save (期限, 顺序, the evidence list) glide and fade
  const body = useRef<HTMLDivElement>(null);
  useLayoutFlip(body, [it, row], { rows: (c) => c.querySelectorAll(":scope > .ov-rows > .ov-row, :scope > .ev") });
  return (
    <>
      <OvHead kicker={kicker} wrap onClose={onClose} edit={<>
        <InlineEdit ariaLabel={t(lang, "pl.d.title")} value={it.text}
          onSave={async (v) => {
            if (v.trim() === "") { toast.info(t(lang, "pl.d.titleEmpty")); return; }
            // a failure stays in the field with the draft (InlineEdit says why), not lost behind a toast (preflight R4)
            if (v.trim() !== it.text) await save({ text: v.trim() }, { rethrow: true });
          }}
          display={<WrapTitle text={it.text} />} />
        <PolishMark meta={it._polish?.text} entity="day_plan_item" entityId={it.id} field="text" />
      </>} />
      <div ref={body} className="dw-b">
        {it.plan_item_id && (
          <div className="dw-sub"><button type="button" className="fb from" onClick={() => setOpen({ kind: "item", id: it.plan_item_id! })}>{t(lang, "pl.d.fromPlan")}</button></div>
        )}
        <OvRows>
          <OvRow label={t(lang, "pl.d.status")}><Verdict it={it} save={save} /></OvRow>
          <OvRow label={t(lang, "pl.d.tasks")}>
            <Chips tasks={it.tasks} onEscape={onClose} onChange={(d) => queue(() => {
              const cur = fresh.day(plan.date, it.id) ?? it;
              return api.patchDayPlanItem(it.id, cur.updated_at, { task_ids: applyDelta(cur.tasks.map((x) => x.id), d) });
            }, { key: JSON.stringify(d) })} />
          </OvRow>
          <OvRow label={t(lang, "pl.d.detail")}><Detail it={it} save={save} /></OvRow>
          <OvRow label={t(lang, "pl.d.order")}>
            <span className="opts">
              <button type="button" className="fb" disabled={idx <= 0} onClick={() => void move(-1)}>{t(lang, "pl.d.up")}</button>
              <button type="button" className="fb" disabled={idx < 0 || idx >= plan.items.length - 1} onClick={() => void move(1)}>{t(lang, "pl.d.down")}</button>
            </span>
          </OvRow>
        </OvRows>
        <Evidence row={row} />
      </div>
      <Delete it={it} date={plan.date} queue={queue} onClose={onClose} />
    </>
  );
}

/** 判定: [自动 · the AI's verdict] [完成] [部分] [未做] — the old 改判 select as one segmented control. */
function Verdict({ it, save }: { it: DayPlanItem; save: (p: DayPlanItemPatch) => Promise<unknown> }) {
  const { lang } = useV2();
  const [, choose] = useChosen<DayStatus | "auto">(it.manual_status ?? "auto");
  const on = it.manual_status ?? "auto";
  const auto = it.ai_status ? t(lang, "pl.d.auto", { s: t(lang, `pl.s.${it.ai_status}` as StrKey) }) : t(lang, "pl.d.autoNone");
  const opts: [DayStatus | "auto", string][] = [["auto", auto], ...STATUSES.map((s): [DayStatus, string] => [s, t(lang, `pl.s.${s}` as StrKey)])];
  return (
    <span className="segf" role="radiogroup" aria-label={t(lang, "pl.d.status")}>
      {opts.map(([v, label]) => (
        <button key={v} type="button" role="radio" aria-checked={on === v} className={`fb${on === v ? " on" : ""}`}
          onClick={() => choose(v, () => save({ manual_status: v === "auto" ? null : v }))}>{label}</button>
      ))}
    </span>
  );
}

/** 具体要求: saved on blur when it changed since the focus (the old page's rule): a judgement or another machine's
 *  edit arriving while you type does not overwrite the box, and an untouched focus never overwrites theirs. */
function Detail({ it, save }: { it: DayPlanItem; save: (p: DayPlanItemPatch) => Promise<unknown> }) {
  const { lang } = useV2();
  const [v, setV] = useState(it.detail);
  const focused = useRef(false), atFocus = useRef(it.detail);
  useEffect(() => { if (!focused.current) setV(it.detail); }, [it.detail]);
  // Esc or a hash change unmounts the drawer without a blur (React calls no onBlur on unmount): save what is typed
  // then too (preflight R2). The latest draft and save are read from a ref at that moment.
  const last = useRef({ v, save });
  last.current = { v, save };
  useEffect(() => () => {
    if (focused.current && last.current.v !== atFocus.current) void last.current.save({ detail: last.current.v });
  }, []);
  return (
    <div className="pm-w">
    <textarea className="inp" rows={3} aria-label={t(lang, "pl.d.detail")} placeholder={t(lang, "pl.d.detailPh")} value={v}
      onChange={(e) => setV(e.target.value)}
      onFocus={() => { focused.current = true; atFocus.current = it.detail; }}
      onBlur={() => { focused.current = false; if (v !== atFocus.current) void save({ detail: v }); }} />
    <PolishMark meta={it._polish?.detail} entity="day_plan_item" entityId={it.id} field="detail" />
    </div>
  );
}

/** The AI's verdict: what it read that day (the timeline's split of the item's tasks), its progress and note, and
 *  the sessions it cites — each opens on the timeline. */
function Evidence({ row }: { row: DayRow }) {
  const { lang } = useV2();
  const it = row.item, ev = it.ai_evidence_sessions ?? [];
  const h = (row.minutes / 60).toFixed(1), n = tn(lang, "tk.u.sess", row.sessions.length);
  return (
    <>
      <h3>{t(lang, "pl.d.judge")} <span className="n">{t(lang, "pl.d.ev", { n: tn(lang, "tk.u.sess", ev.length) })}</span><span className="grow" /></h3>
      <div className="judge">
        {it.ai_status
          ? <span>{t(lang, "pl.d.judgeNote", { h, n, s: t(lang, `pl.s.${it.ai_status}` as StrKey) })}</span>
          : <span className="mute">{t(lang, it.tasks.length ? "pl.d.judgeNone" : "pl.d.judgeNoTask", { h, n })}</span>}
        {it.ai_progress && <span className="prog">{it.ai_progress}</span>}
        {it.ai_note && <span className="mute">{it.ai_note}</span>}
      </div>
      {ev.map((s) => {
        const day = jstDateOf(s.started_at);
        return (
          <div key={s.id} className="ev">
            <a className="tm" href={`#/v2/timeline/${weekOfDate(day)}?day=${day}&s=${encodeURIComponent(s.id)}`}
              aria-label={t(lang, "pl.d.evInTl", { t: `${mdOf(day)} ${hmOf(Date.parse(s.started_at))}` })}>{hmOf(Date.parse(s.started_at))}</a>
            <span className="sm">{s.summary || "--"}</span>
          </div>
        );
      })}
    </>
  );
}

/** 删除这条, in the action bar: asks in the shared Confirm (a window above the drawer; Esc closes only it). */
function Delete({ it, date, queue, onClose }: {
  it: DayPlanItem; date: string;
  /** The drawer's own queue: a delete waits for a save still in flight and then carries its fresh updated_at. */
  queue: ReturnType<typeof usePlanQueue>; onClose: () => void;
}) {
  const { lang } = useV2();
  const fresh = useFresh();
  const [step, setStep] = useState<"idle" | "confirm" | "busy">("idle");
  const trigger = useRef<HTMLButtonElement>(null);
  const go = async () => {
    setStep("busy");
    const ok = await queue(async () => { await api.deleteDayPlanItem(it.id, (fresh.day(date, it.id) ?? it).updated_at); return true; });
    // the confirm closes with the drawer (one commit: the drawer's focus return runs after the confirm's)
    setStep("idle");
    if (ok) { toast.info(t(lang, "pl.d.deleted")); onClose(); }
  };
  return (
    <div className="dw-acts">
      <ActionBar>
        {/* focused on click (Safari does not): the confirm hands focus back to what had it at open */}
        <OvBtn ref={trigger} kind="danger" onClick={() => { trigger.current?.focus(); setStep("confirm"); }}>{t(lang, "pl.d.delete")}</OvBtn>
      </ActionBar>
      <Confirm open={step !== "idle"} title={t(lang, "ov.confirm.delete")} message={<>{t(lang, "pl.d.delConfirm")}<br /><b>{t(lang, "ov.confirm.undo")}</b></>}
        confirmLabel={t(lang, "pl.d.delDo")} busy={step === "busy"} onCancel={() => setStep("idle")} onConfirm={() => void go()} />
    </div>
  );
}
