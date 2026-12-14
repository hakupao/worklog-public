import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useLayoutFlip } from "../../motion/flip";
import { api } from "../../api/client";
import { ownRefetch } from "../../api/dataChange";
import { keys } from "../../api/queries";
import type { Horizon, PlanItem, PlanItemPatch } from "../../api/types";
import { InlineEdit } from "../../components/InlineEdit";
import { toast } from "../../components/Toast";
import { currentWeek } from "../../lib/jst";
import { TaskForm } from "../../components/TaskForm";
import type { StrKey } from "../../i18n/strings";
import { t } from "../../i18n/t";
import { jstDate, mdOf } from "../../predict/time";
import { useV2 } from "../../ui/context";
import { PolishMark } from "../../ui/PolishMark";
import { lineColor } from "../../ui/palette";
import { DateField } from "../../ui/ov/DateField";
import { ActionBar, OvBtn, OvHead, OvRow, OvRows, WrapTitle } from "../../ui/ov/parts";
import type { Band } from "../timeline/week";
import { applyDelta, Chips } from "./Chips";
import { dowShort } from "./codes";
import { closedRows, HORIZONS, isIdle, ttGroups, type TtRow } from "./layout";
import { useChosen, useFresh, usePlanQueue, type QueueOpts } from "./write";
import { diagIdOf, withDiag } from "../../diag/report";

/** One plan item in the drawer (prototype page-plan.html renderPlan, plus every action of the old PlanRow; overlays B:
 *  the kind as the kicker, the editable text as the title, ruled rows, the closing moves in the action bar):
 *  上周遗留, its text, 档位, 案件, 截止日, order, this week's run, and 完成 / 放弃 / 转成案件 — or 恢复 once closed. */
export function ItemDrawer({ id, stripDays, stripBands, onClose }: {
  id: string; stripDays: string[]; stripBands: (Band | null)[]; onClose: () => void;
}) {
  const { lang } = useV2();
  // the page's own cache keys (the timetable reads both): no extra request
  const active = useQuery({ queryKey: keys.planItems(false), queryFn: () => api.planItems(false) });
  const closed = useQuery({ queryKey: keys.planItems(true), queryFn: () => api.planItems(true) });
  const a = Array.isArray(active.data) ? active.data : null, c = Array.isArray(closed.data) ? closed.data : null;
  const item = a?.find((p) => p.id === id) ?? c?.find((p) => p.id === id);
  const row = item ? (item.status === "active" ? ttGroups([item], stripBands).flatMap((g) => g.rows)[0] : closedRows([item], stripBands)[0]) : undefined;
  const kicker = t(lang, "pl.d.itemKind", { h: item ? t(lang, `pl.h.${item.horizon}` as StrKey) : "" });
  return (
    <div className="dw ov-dw pl-dw" style={{ "--lc": item?.tasks[0] ? lineColor(item.tasks[0].id) : "#ffad3a" } as CSSProperties}>
      {item && row
        ? <Body kicker={kicker} item={item} row={row} siblings={(a ?? []).filter((p) => p.horizon === item.horizon && p.status === "active")} stripDays={stripDays} onClose={onClose} />
        : <>
            <OvHead kicker={kicker} wrap onClose={onClose} />
            <div className="dw-b">
              {a && c
                ? <p className="mute" role="status">{t(lang, "pl.d.notFound")}</p>
                : active.isError || closed.isError
                ? <p className="mute" role="alert">{withDiag(t(lang, "pl.d.loadFailed"), diagIdOf(active.error ?? closed.error))} <button type="button" className="fb" onClick={() => ownRefetch(() => { void active.refetch(); void closed.refetch(); })}>{t(lang, "tl.retry")}</button></p>
                : <p className="mute" role="status">{t(lang, "pl.d.loading")}</p>}
            </div>
          </>}
    </div>
  );
}

/** The head is drawn here, not by the drawer: the title's save goes through this body's queue (one queue per drawer). */
function Body({ kicker, item, row, siblings, stripDays, onClose }: {
  kicker: string; item: PlanItem; row: TtRow; siblings: PlanItem[]; stripDays: string[]; onClose: () => void;
}) {
  const { lang } = useV2();
  const queue = usePlanQueue(), fresh = useFresh();
  // writes queue up (preflight R1); each carries the item's updated_at as of its turn
  const save = (p: PlanItemPatch, o: QueueOpts = {}) =>
    queue(() => api.patchPlanItem(item.id, (fresh.item(item.id) ?? item).updated_at, p), { key: JSON.stringify(p), ...o });
  const idx = siblings.findIndex((p) => p.id === item.id), open = item.status === "active";
  // New items all start at sort 0, so a move renumbers the whole horizon to its displayed order (the old page's move) —
  // the order as it is when the move's turn comes (review A).
  const move = (dir: -1 | 1) => queue(async () => {
    const all = fresh.items(), h = (fresh.item(item.id) ?? item).horizon;
    const order = all ? all.filter((p) => p.horizon === h && p.status === "active") : [...siblings];
    const i = order.findIndex((p) => p.id === item.id), j = i + dir;
    if (i < 0 || j < 0 || j >= order.length) return null;
    [order[i], order[j]] = [order[j], order[i]];
    let last: PlanItem | null = null;
    for (const [i, x] of order.entries()) {
      if (x.sort === i) continue;
      last = await api.patchPlanItem(x.id, (fresh.item(x.id) ?? x).updated_at, { sort: i });
    }
    return last;
  });
  const [converting, setConverting] = useState(false);
  const [, chooseHorizon] = useChosen<Horizon>(item.horizon);
  // §8: rows that come and go with a save (期限, 顺序, the evidence list) glide and fade
  const body = useRef<HTMLDivElement>(null);
  useLayoutFlip(body, [item, row], { rows: (c) => c.querySelectorAll(":scope > .ov-rows > .ov-row, :scope > .ev") });
  return (
    <>
      <OvHead kicker={kicker} wrap onClose={onClose} edit={<>
        <InlineEdit ariaLabel={t(lang, "pl.d.title")} value={item.text}
          onSave={async (v) => {
            if (v.trim() === "") { toast.info(t(lang, "pl.d.titleEmpty")); return; }
            // a failure stays in the field with the draft (InlineEdit says why), not lost behind a toast (preflight R4)
            if (v.trim() !== item.text) await save({ text: v.trim() }, { rethrow: true });
          }}
          display={<WrapTitle text={item.text} />} />
        <PolishMark meta={item._polish?.text} entity="plan_item" entityId={item.id} field="text" />
      </>} />
      <div ref={body} className="dw-b">
        {item.stale && open && (
          <div className="stale" role="status">
            <span className="lamp red" />
            <span>{t(lang, "pl.d.stale", { w: item.week ?? "" })}</span>
            <span className="grow" />
            <button type="button" className="fb pri" onClick={() => void save({ week: currentWeek() })}>{t(lang, "pl.d.keep")}</button>
            <button type="button" className="fb" onClick={() => void save({ horizon: "near" })}>{t(lang, "pl.d.demote")}</button>
          </div>
        )}
        {!open && <p className="mute closedNote">{t(lang, item.status === "done" ? "pl.d.closedDone" : "pl.d.closedDropped", { d: item.done_at ? mdOf(jstDate(Date.parse(item.done_at))) : "--" })}</p>}
        <OvRows>
          <OvRow label={t(lang, "pl.d.horizon")}>
            <span className="segf" role="radiogroup" aria-label={t(lang, "pl.d.horizon")}>
              {HORIZONS.map((h: Horizon) => (
                <button key={h} type="button" role="radio" aria-checked={item.horizon === h} className={`fb${item.horizon === h ? " on" : ""}`}
                  onClick={() => chooseHorizon(h, () => save({ horizon: h }))}>{t(lang, `pl.h.${h}` as StrKey)}</button>
              ))}
            </span>
          </OvRow>
          <OvRow label={t(lang, "pl.d.tasks")}>
            <Chips tasks={item.tasks} onEscape={onClose} onChange={(d) => queue(() => {
              const cur = fresh.item(item.id) ?? item;
              return api.patchPlanItem(item.id, cur.updated_at, { task_ids: applyDelta(cur.tasks.map((x) => x.id), d) });
            }, { key: JSON.stringify(d) })} />
          </OvRow>
          {item.horizon === "daily" && <OvRow label={t(lang, "pl.d.until")}><Until item={item} save={save} /></OvRow>}
          {open && (
            <OvRow label={t(lang, "pl.d.order")}>
              <span className="opts">
                <button type="button" className="fb" disabled={idx <= 0} onClick={() => void move(-1)}>{t(lang, "pl.d.up")}</button>
                <button type="button" className="fb" disabled={idx < 0 || idx >= siblings.length - 1} onClick={() => void move(1)}>{t(lang, "pl.d.down")}</button>
              </span>
            </OvRow>
          )}
        </OvRows>
        <h3>{t(lang, "pl.d.week")}<span className="grow" /></h3>
        <div className="wkline">
          {stripDays.map((d, i) => (
            <span key={d} className={row.perDay[i] > 0 ? "on" : undefined}>
              <b>{row.perDay[i] > 0 ? (row.perDay[i] / 60).toFixed(1) : "–"}</b>{dowShort(lang, d)}
            </span>
          ))}
        </div>
        {/* kept mounted: closing plays the window's exit */}
        <TaskForm open={converting} defaultTitle={item.text} onCancel={() => setConverting(false)}
          onCreated={(task) => {
            setConverting(false);
            // the old page's 转成案件: link the new task and close the far item in one write
            void queue(() => {
              const cur = fresh.item(item.id) ?? item;
              return api.patchPlanItem(item.id, cur.updated_at, { task_ids: applyDelta(cur.tasks.map((x) => x.id), { add: task.id }), status: "done" });
            });
          }} />
      </div>
      <ActionBar>
        {open
          ? <>
              <OvBtn kind="primary" onClick={() => void save({ status: "done" })}>{t(lang, "pl.d.done")}</OvBtn>
              <OvBtn onClick={() => void save({ status: "dropped" })}>{t(lang, "pl.d.drop")}</OvBtn>
              {item.horizon === "far" && <OvBtn onClick={() => setConverting(true)}>{t(lang, "pl.d.convert")}</OvBtn>}
            </>
          : <OvBtn kind="primary" onClick={() => void save({ status: "active" })}>{t(lang, "pl.d.restore")}</OvBtn>}
      </ActionBar>
    </>
  );
}

/** 截止日 (daily only): DateField commits each date that parses while typing, so this keeps a draft and saves once,
 *  on blur (never a half-typed draft that is no date); empty clears it. Past it (or with every task done) the item is
 *  不在期 and no longer comes into a day. */
function Until({ item, save }: { item: PlanItem; save: (p: PlanItemPatch) => Promise<unknown> }) {
  const { lang } = useV2();
  const [v, setV] = useState(item.until_date ?? "");
  const focused = useRef(false), ok = useRef(true);     // ok: the field shows a date (or empty), not a half-typed text
  useEffect(() => { if (!focused.current) setV(item.until_date ?? ""); }, [item.until_date]);
  // Esc or a hash change unmounts without a blur: save a changed date then too (preflight R2)
  const last = useRef({ v, item, save });
  last.current = { v, item, save };
  useEffect(() => () => {
    const { v: d, item: it, save: sv } = last.current;
    if (focused.current && ok.current && (d || null) !== it.until_date) void sv({ until_date: d || null });
  }, []);
  return (
    <span className="opts" onFocus={() => { focused.current = true; }}>
      <DateField clearable className="inp" label={t(lang, "pl.d.until")} value={v || null}
        onChange={(d) => setV(d ?? "")} onValid={(b) => { ok.current = b; }}
        onBlur={(ok) => {
          focused.current = false;
          const next = v || null;
          if (!ok || next === item.until_date) return;
          void save({ until_date: next });
        }} />
      {isIdle(item) && <span className="badge idle">{t(lang, "pl.tag.idle")}</span>}
    </span>
  );
}
