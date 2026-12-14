import { useRef, useState } from "react";
import { useTasks, useTaskTotals } from "../api/queries";
import { t } from "../i18n/t";
import { useV2 } from "../ui/context";
import { Listbox, type ListOption } from "../ui/ov/Listbox";
import { TaskForm } from "./TaskForm";

export interface TaskSelectProps {
  value: string | null;
  onChange: (taskId: string | null) => void;
  /** F5: called whenever the component is done WITHOUT a real change to send — Esc, blurring the
   *  picker (unless focus moved into the "＋ 新建案件…" dialog), re-picking the value that was
   *  already selected, or cancelling that dialog. The caller (SessionCard) owns what "done" means
   *  (leaving task-editing mode) and where focus goes back to. */
  onExit?: () => void;
  /** Prefilled 项目 for the "＋ 新建案件…" dialog (the session's directory name). */
  defaultProject?: string;
  disabled?: boolean;
  /** Text of the `value === null` option; defaults to 未关联 (tl.unlinked). */
  emptyLabel?: string;
  /** Tasks not to offer (already linked where the picker adds one more: the v2 计划 drawer's chips). */
  exclude?: string[];
}

/** The 案件 dropdown reused wherever a session or note is (re)assigned to a task. Options are the
 *  open/hold tasks plus whichever task is currently linked (even if it has since been completed —
 *  otherwise picking it back up would be impossible from here), "未关联", and a "＋ 新建案件…"
 *  entry that opens a minimal creation dialog and links the session to the task it creates. */
export function TaskSelect({ value, onChange, onExit, defaultProject, disabled, emptyLabel, exclude = [] }: TaskSelectProps) {
  const { lang } = useV2();
  const tasksQuery = useTasks();
  // each row's hint: the task's total hours (the 案件 page's 合计), when the totals have it
  const totals = useTaskTotals().data;
  const hours = new Map((Array.isArray(totals) ? totals : []).filter((x) => typeof x?.total_minutes === "number").map((x) => [x.id, x.total_minutes]));
  const [dialogOpen, setDialogOpen] = useState(false);
  // read by the picker's blur, which fires as TaskForm takes focus: a ref set in the same handler as the open, never a
  // closed-over state that may still say "closed"
  const dialogRef = useRef(false);

  const tasks = tasksQuery.data ?? [];
  const selectable = tasks
    .filter((x) => (x.status === "open" || x.status === "hold" || x.id === value) && !exclude.includes(x.id))
    .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)); // id descending
  const options: ListOption<string | null>[] = [
    { value: null, label: emptyLabel ?? t(lang, "tl.unlinked") },
    ...selectable.map((x) => {
      const m = hours.get(x.id);
      return { value: x.id, label: `${x.id} ${x.title}`, hint: m !== undefined ? `${(m / 60).toFixed(1)}h` : undefined };
    }),
  ];

  /** F5: cancelling the dialog leaves task-editing mode entirely, not just the dialog — there is
   *  nothing left to do with a bare picker once its reason for opening (creating a task) is gone. */
  function cancelDialog() {
    dialogRef.current = false;
    setDialogOpen(false);
    onExit?.();
  }

  // The Listbox owns the F5 paths: Esc on a closed popup (stopped there — final review B-C2: it must not also reach a
  // host's own Escape handling, e.g. NoteForm's container, which would cancel the whole form), a blur without a pick,
  // and re-picking the current value. onExit is always passed so that Esc is always consumed here. The one exception
  // is the blur caused by "＋ 新建案件…" opening its dialog: the dialog is how this component finishes its job.
  return (
    <>
      <Listbox<string | null>
        label={t(lang, "ts.label")}
        className="task-select"
        value={value}
        options={options}
        onChange={onChange}
        onExit={() => { if (!dialogRef.current) onExit?.(); }}
        disabled={disabled}
        create={{ label: () => t(lang, "ts.new"), onCreate: () => { dialogRef.current = true; setDialogOpen(true); } }}
      />

      {/* kept mounted: closing plays the window's exit (the body, and its requesters query, mount only while open) */}
      <TaskForm
        open={dialogOpen}
        defaultProject={defaultProject}
        onCreated={(task) => {
          dialogRef.current = false;
          setDialogOpen(false);
          onChange(task.id); // SessionCard's handleTaskChange itself leaves task-editing mode.
        }}
        onCancel={cancelDialog}
      />
    </>
  );
}
