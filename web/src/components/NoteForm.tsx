import type { KeyboardEvent } from "react";
import { useRef, useState } from "react";
import { useCreateNote } from "../api/queries";
import { ValidationError } from "../api/client";
import { t } from "../i18n/t";
import { isComposingEvent } from "../lib/ime";
import { parseHoursInput } from "../lib/format";
import { dayLabel, todayJst, weekOfDate } from "../lib/jst";
import { isMobileHash, mHref } from "../m/route";
import { navigate } from "../motion/page";
import { useV2 } from "../ui/context";
import { DateField } from "../ui/ov/DateField";
import { ActionBar, OvBtn, OvRow, OvRows } from "../ui/ov/parts";
import { TaskSelect } from "./TaskSelect";
import { toast } from "./Toast";
import { diagIdOf, withDiag } from "../diag/report";

const GENERIC_SAVE_FAILURE = "保存失败";
const FUTURE_DATE_MESSAGE = "日期不能晚于明天，请检查是不是打错了";
const DAY_MS = 86_400_000;

/** Parses a plain "YYYY-MM-DD" string into a UTC-midnight timestamp for day-difference arithmetic
 *  ONLY — never a time-zone conversion (the string already denotes a Tokyo calendar day, exactly
 *  like jst.ts's own helpers). NaN for anything malformed. */
function toUtcMs(date: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export interface NoteFormProps {
  /** Prefilled date: the day this form was opened from (a DayGroup's "＋ 补记"), or `todayJst()`
   *  for the page-level "＋ 手动添加记录" entry point. */
  initialDate: string;
  /** The week currently on screen. A created note whose date falls outside it gets a "已添加到
   *  <date>" toast with a 前往 action instead of silently vanishing from view. */
  week: string;
  /** Task 7's "只看此目录" filter. While active, DayGroup hides every note, so a note created
   *  during that filter needs its own toast — it will not actually appear. */
  directoryFilterActive: boolean;
  onClose: () => void;
}

/** The "补记" (manual note) creation form — task 8; the content of the dock's 补记 panel (ui/NotePanel), on the
 *  B grammar: one ruled row per field (日期 / 内容 / 用时 / 案件) and an action bar of 取消 / 添加. */
export function NoteForm({ initialDate, week, directoryFilterActive, onClose }: NoteFormProps) {
  const { lang } = useV2();
  const createNote = useCreateNote();
  const [date, setDate] = useState(initialDate);
  const [text, setText] = useState("");
  const [hoursText, setHoursText] = useState("");
  const [taskId, setTaskId] = useState<string | null>(null);
  const [textError, setTextError] = useState<string | null>(null);
  const [dateError, setDateError] = useState<string | null>(null);
  // the date field shows a date: while it shows a partial / invalid / empty text, `date` is only the last parsed one
  const [dateOk, setDateOk] = useState(true);
  const [hoursError, setHoursError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const composingRef = useRef(false);
  const textInputRef = useRef<HTMLInputElement | null>(null);

  // Final review B-I3: before the `<form>` -> `<div role="group">` refactor (see below), a native
  // form submitted on Enter from ANY field; that regressed silently for 日期/用时, which had no
  // handler of their own. This one is generic (IME-guarded Enter -> submit, nothing text-specific)
  // and is shared by all three fields rather than copied.
  function handleEnterKeyDown(e: KeyboardEvent<HTMLInputElement>): void {
    if (e.key === "Enter") {
      if (isComposingEvent(e, composingRef.current)) return; // an IME confirming its composition, not a real Enter
      e.preventDefault();
      void submit();
    }
  }

  function handleContainerKeyDown(e: KeyboardEvent<HTMLDivElement>): void {
    if (e.key !== "Escape") return;
    if (isComposingEvent(e, composingRef.current)) return; // clearing an IME reading, not "cancel the form"
    // Fix round 1 (LOST INPUT): TaskSelect's "＋新建案件…" dialog is a plain child of this
    // container (not a portal), so an Escape it handles still bubbles up here as a React
    // synthetic event even though the dialog's own handler now stops native propagation. A
    // dialog's Escape is scoped to closing ONLY that dialog — never cascade it into discarding
    // this whole form's typed date/text/hours. Belt-and-suspenders alongside TaskForm.tsx's own
    // stopPropagation: this holds even if some future sub-dialog forgets to call it.
    // Only a dialog nested in this form counts: the 补记 panel this form sits in is a dialog too (it contains us).
    const dlg = (e.target as HTMLElement | null)?.closest('[role="dialog"]');
    if (dlg && !dlg.contains(e.currentTarget)) return;
    e.preventDefault();
    // Final review B-C2 (generalized): this Esc is consumed here (closing the form) — it must not
    // also reach any ancestor Esc handler this form happens to be nested inside.
    e.stopPropagation();
    onClose();
  }

  async function submit(): Promise<void> {
    if (submitting) return;
    setTextError(null);
    setDateError(null);
    setHoursError(null);

    const trimmed = text.trim();
    let hasError = false;
    if (trimmed === "") {
      setTextError("请输入内容");
      hasError = true;
    }

    // A typo guard, not a hard cutoff at today: tomorrow is allowed (time-zone skew between the
    // browser and the server), anything further ahead almost certainly means a mistyped date.
    const todayMs = toUtcMs(todayJst());
    const dateMs = toUtcMs(date);
    if (!dateOk) {
      setDateError(t(lang, "df.bad"));
      hasError = true;
    } else if (!Number.isFinite(dateMs) || (dateMs - todayMs) / DAY_MS > 1) {
      setDateError(FUTURE_DATE_MESSAGE);
      hasError = true;
    }

    let minutes: number | undefined;
    if (hoursText.trim() !== "") {
      const parsed = parseHoursInput(hoursText);
      if (!parsed.ok) {
        setHoursError(parsed.reason);
        hasError = true;
      } else {
        minutes = parsed.minutes;
      }
    }

    if (hasError) return;

    setSubmitting(true);
    try {
      // date is always sent, exactly as the DateField yields it ("YYYY-MM-DD") — never
      // routed through `new Date(...)`, which is how a note would land on the wrong day in
      // another time zone. minutes is OMITTED (not sent as undefined-via-key) when the duration
      // box was left empty; 0 is a real value and is sent as-is. task_id is null, never "".
      // The created row itself is not read here — it arrives via the invalidated timeline
      // refetch (useCreateNote's onSettled), same as every other write hook in this app.
      await createNote.mutateAsync({
        text: trimmed,
        date,
        task_id: taskId,
        ...(minutes !== undefined ? { minutes } : {}),
      });
      onClose();
      if (weekOfDate(date) !== week) {
        toast.info(`已添加到 ${dayLabel(date)}`, {
          label: "前往",
          onClick: () => {
            // the phone shell's timeline takes the day itself; the desktop one, its week
            navigate(isMobileHash(window.location.hash) ? mHref("tl", date) : `#/v2/timeline/${weekOfDate(date)}`);
          },
        });
      } else if (directoryFilterActive) {
        toast.info("已添加（筛选中不显示补记）");
      }
    } catch (err) {
      if (err instanceof ValidationError) {
        setTextError(err.issues[0]?.message ?? GENERIC_SAVE_FAILURE);
      } else {
        toast.error(withDiag(GENERIC_SAVE_FAILURE, diagIdOf(err)));
      }
    } finally {
      setSubmitting(false);
    }
  }

  const L = { date: t(lang, "nf.date"), text: t(lang, "nf.text"), hours: t(lang, "nf.hours"), task: t(lang, "nf.task") };
  const err = (m: string | null) => m && <span role="alert" className="err">{m}</span>;
  return (
    // A plain <div>, not a <form>: TaskSelect's "＋新建案件…" dialog (TaskForm.tsx) used to render inside this
    // component (it is portalled now), and nesting a <form> inside a <form> is invalid HTML. Enter-to-submit is
    // hand-rolled on the fields (IME-safe, see handleEnterKeyDown) and 添加 has its own onClick, so no native
    // form-submission semantics are relied upon.
    <div role="group" className="nf" aria-label={t(lang, "nav.note")} onKeyDown={handleContainerKeyDown}>
      <OvRows>
        <OvRow label={L.date}>
          <DateField
            label={L.date}
            className={`num${dateError ? " is-error" : ""}`}
            value={date || null}
            disabled={submitting}
            onChange={(v) => setDate(v ?? "")}
            onKeyDown={handleEnterKeyDown}
            onValid={setDateOk}
          />
          {err(dateError)}
        </OvRow>
        <OvRow label={L.text}>
          <input
            ref={textInputRef}
            type="text"
            aria-label={L.text}
            placeholder={t(lang, "nf.textPh")}
            autoFocus
            className={`nf-text${textError ? " is-error" : ""}`}
            value={text}
            disabled={submitting}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={handleEnterKeyDown}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
            }}
          />
          {err(textError)}
        </OvRow>
        <OvRow label={L.hours}>
          <input
            type="text"
            aria-label={L.hours}
            placeholder={t(lang, "nf.hoursPh")}
            className={`num${hoursError ? " is-error" : ""}`}
            value={hoursText}
            disabled={submitting}
            onChange={(e) => setHoursText(e.target.value)}
            onKeyDown={handleEnterKeyDown}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
            }}
          />
          {err(hoursError)}
        </OvRow>
        <OvRow label={L.task}>
          <TaskSelect value={taskId} onChange={setTaskId} disabled={submitting} />
        </OvRow>
      </OvRows>
      <ActionBar>
        <OvBtn disabled={submitting} onClick={onClose}>{t(lang, "ov.cancel")}</OvBtn>
        <OvBtn kind="primary" disabled={submitting} onClick={() => void submit()}>{t(lang, "nf.add")}</OvBtn>
      </ActionBar>
    </div>
  );
}
