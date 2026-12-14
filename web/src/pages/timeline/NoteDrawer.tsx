import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useDeleteNote, usePatchNote } from "../../api/queries";
import type { Note, Task } from "../../api/types";
import { InlineEdit } from "../../components/InlineEdit";
import { TaskSelect } from "../../components/TaskSelect";
import { toast } from "../../components/Toast";
import { minutesToHoursInput, parseHoursInput } from "../../lib/format";
import type { StrKey } from "../../i18n/strings";
import { t } from "../../i18n/t";
import { mdOf, weekdayOfDate } from "../../predict/time";
import { useV2 } from "../../ui/context";
import { PolishMark } from "../../ui/PolishMark";
import { machineLabel } from "../../ui/machine";
import { lineColor } from "../../ui/palette";
import { BADGE_H, TaskBadge } from "../../ui/TaskBadge";
import { Confirm } from "../../ui/ov/Confirm";
import { ActionBar, OvBtn, OvHead, OvRow, OvRows } from "../../ui/ov/parts";
import { elapsed, taskCode } from "../now/format";
import { linkedTask } from "./rows";
import { reportWriteError, shortId } from "./SessionDrawer";

/** A 补记 in the drawer (the old NoteRow's edits): its text, its minutes (清除 = no duration), its 案件, delete. */
export function NoteDrawer({ n, tasks, onClose }: { n: Note; tasks: Record<string, Task>; onClose: () => void }) {
  const { lang } = useV2();
  const patch = usePatchNote(), del = useDeleteNote();
  const [picking, setPicking] = useState(false), [confirming, setConfirming] = useState(false);
  const box = useRef<HTMLDivElement>(null), pickBtn = useRef<HTMLButtonElement>(null), delBtn = useRef<HTMLButtonElement>(null);
  const was = useRef(false);
  // same focus rules as the session drawer: onto the picker, back to the button that opened it (the delete confirm
  // does its own: focus on 取消, back to what had it at open — delBtn, focused on click)
  useEffect(() => {
    if (picking) box.current?.querySelector<HTMLElement>("[role=combobox]")?.focus(); else if (was.current) pickBtn.current?.focus();
    was.current = picking;
  }, [picking]);
  const k = linkedTask(n, tasks), date = n.ts.slice(0, 10);
  const save = (p: { text?: string; minutes?: number | null; task_id?: string | null }) =>
    patch.mutateAsync({ id: n.id, updatedAt: n.updated_at, patch: p }).then(() => {});
  const relink = async (v: string | null) => {
    setPicking(false);
    if (v === k) return;
    try { await save({ task_id: v }); } catch (err) { reportWriteError(lang, err); }
  };
  const remove = async () => {
    try {
      await del.mutateAsync({ id: n.id, updatedAt: n.updated_at });
      setConfirming(false);               // closes with the drawer (one commit: the drawer's focus return runs last)
      onClose();
      toast.info(t(lang, "tl.n.deleted"));
    } catch (err) { setConfirming(false); reportWriteError(lang, err); }
  };
  return (
    <div className="dw ov-dw" style={{ "--lc": lineColor(k) } as CSSProperties}>
      <OvHead kicker={`${t(lang, "ov.kick.note")} · ${shortId(n.id)}`} wrap title={t(lang, "tl.row.note")} onClose={onClose} />
      <div className="dw-b">
        <div className="dw-sub">
          {k && <TaskBadge id={k} height={BADGE_H.drawer} />}
          <span className="code">{taskCode(k)}</span>
          <div className="dw-when"><b>{t(lang, "tl.p.when", { d: mdOf(date), w: t(lang, `tl.dow.${weekdayOfDate(date)}` as StrKey), t: n.ts.slice(11, 16) })}</b> · {machineLabel(n.machine)}</div>
        </div>
        <InlineEdit ariaLabel={t(lang, "tl.n.text")} className="prose" multiline value={n.text}
          onSave={async (d) => { if (d.trim() === "") { toast.info(t(lang, "tl.n.empty")); return; } await save({ text: d.trim() }); }}
          display={<span>{n.text}</span>} />
        <PolishMark meta={n._polish?.text} entity="note" entityId={n.id} field="text" />
        <OvRows>
          <OvRow label={t(lang, "tl.n.minutes")}>
            <InlineEdit ariaLabel={t(lang, "tl.n.minutes")} className="hours-edit num" value={n.minutes !== null ? minutesToHoursInput(n.minutes) : ""} placeholder="h"
              parse={parseHoursInput}
              onSave={async (d) => { const p = parseHoursInput(d); if (p.ok) await save({ minutes: p.minutes }); }}
              restore={n.minutes !== null ? { label: t(lang, "tl.n.clear"), onRestore: () => save({ minutes: null }) } : undefined}
              display={n.minutes !== null ? elapsed(n.minutes * 60_000) : t(lang, "tl.n.add")} />
          </OvRow>
          <OvRow label={t(lang, "tl.p.task")}>
            <div ref={box} className="opts">
              {k ? <span className="cur"><TaskBadge id={k} height={BADGE_H.chip} /><span>{tasks[k].title}</span></span> : <span className="mute">{t(lang, "tl.unlinked")}</span>}
              {picking
                ? <TaskSelect value={k} onChange={(v) => void relink(v)} onExit={() => setPicking(false)} />
                : <button ref={pickBtn} type="button" className="fb lg2-fill" onClick={() => setPicking(true)}>{t(lang, k ? "tl.p.change" : "tl.p.pick")}</button>}
            </div>
          </OvRow>
          <OvRow label={t(lang, "tl.p.id")}><span className="mono id">{n.id}</span></OvRow>
        </OvRows>
      </div>
      <div className="dw-acts">
        <ActionBar>
          <OvBtn ref={delBtn} kind="danger" onClick={() => { delBtn.current?.focus(); setConfirming(true); }}>{t(lang, "tl.n.delete")}</OvBtn>
        </ActionBar>
        <Confirm open={confirming} title={t(lang, "ov.confirm.delete")} message={<b>{t(lang, "ov.confirm.undo")}</b>}
          confirmLabel={t(lang, "tl.n.delete")} busy={del.isPending} onCancel={() => setConfirming(false)} onConfirm={() => void remove()} />
      </div>
    </div>
  );
}
