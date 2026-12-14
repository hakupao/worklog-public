import type { KeyboardEvent } from "react";
import { useRef, useState, type RefObject } from "react";
import { ValidationError } from "../api/client";
import { useCreateTask, useRequesters, useTasks } from "../api/queries";
import type { Task, TaskCreate } from "../api/types";
import { t, tn } from "../i18n/t";
import { isComposingEvent } from "../lib/ime";
import { todayJst } from "../lib/jst";
import { countByRequester } from "../lib/requesters";
import { useV2 } from "../ui/context";
import { DateField } from "../ui/ov/DateField";
import { Listbox } from "../ui/ov/Listbox";
import { ActionBar, OvBtn, OvRow, OvRows } from "../ui/ov/parts";
import { Window } from "../ui/ov/Window";
import { toast } from "./Toast";
import { diagIdOf, withDiag } from "../diag/report";

export interface TaskFormProps {
  /** Prefilled 项目 — the session's directory name when opened from TaskSelect, absent for the
   *  page-level "＋ 新建案件" entry point. */
  defaultProject?: string;
  /** Prefilled 案件名 — e.g. the plan item being converted into a 案件. */
  defaultTitle?: string;
  onCreated: (task: Task) => void;
  onCancel: () => void;
  /** default true. Callers keep it mounted and flip this, so the window's exit frames play (表 300 / 里 450ms). */
  open?: boolean;
}

/** The ONE create-task form/dialog in the app (contract item 2), reused both by TasksPage's
 *  "＋ 新建案件" and by TaskSelect's inline "＋ 新建案件…" — previously two copies of the same
 *  three fields; this adds 受領日/考え方 and is now the single source of truth for both callers.
 *  A B window (overlays §2.2): one ruled row per field, 取消 / 创建 in the action bar, ⌘↵ / Ctrl↵ creates (plain
 *  Enter too, from a one-line field — the old native form's implicit submit). Portalled to <body>, so a drawer or the
 *  补记 panel it opens from never clips it, and on the layer stack: its Esc closes only it. The fields live in a body
 *  that mounts with the window (no requesters query while closed) and is keyed per open, so every open starts fresh
 *  even when it lands inside the last close's exit frames. 依頼元 is a free Listbox (any typed name is valid; known
 *  ones are offered, a new one as 「＋ 新增依頼元」); 受領日 stays native until the DateField task. */
export function TaskForm({ open = true, onCancel, ...p }: TaskFormProps) {
  const { lang } = useV2();
  const first = useRef<HTMLInputElement>(null);
  const [gen, setGen] = useState(0), [was, setWas] = useState(open);
  if (open !== was) { setWas(open); if (open) setGen((g) => g + 1); }
  return (
    <Window open={open} onClose={onCancel} label={t(lang, "tf.title")} title={t(lang, "tf.title")} className="ov-tf"
      initialFocus={() => first.current}>
      <TaskFormBody key={gen} {...p} onCancel={onCancel} first={first} />
    </Window>
  );
}

function TaskFormBody({ defaultProject, defaultTitle, onCreated, onCancel, first }: Omit<TaskFormProps, "open"> & { first: RefObject<HTMLInputElement | null> }) {
  const { lang } = useV2();
  const requestersQuery = useRequesters();
  const perRequester = countByRequester(useTasks().data ?? []);      // each name's 「n 件」
  const createTask = useCreateTask();
  const [requester, setRequester] = useState("");
  const [title, setTitle] = useState(defaultTitle ?? "");
  const [project, setProject] = useState(defaultProject ?? "");
  const [receivedAt, setReceivedAt] = useState(todayJst());
  const [thinking, setThinking] = useState("");
  const [requesterError, setRequesterError] = useState<string | null>(null);
  const [titleError, setTitleError] = useState<string | null>(null);
  // 受領日 shows a date: while it shows a partial / invalid / empty text, `receivedAt` is only the last parsed one
  const [receivedOk, setReceivedOk] = useState(true);
  const [receivedError, setReceivedError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function onKey(e: KeyboardEvent<HTMLDivElement>): void {
    if (e.key !== "Enter" || isComposingEvent(e, false)) return;     // an IME confirming its reading is not "create"
    const field = (e.target as HTMLElement).tagName;
    if (!(e.metaKey || e.ctrlKey) && field !== "INPUT") return;        // a textarea's Enter is a newline
    e.preventDefault();
    void handleSubmit();
  }

  async function handleSubmit(): Promise<void> {
    if (submitting) return;
    setRequesterError(null);
    setTitleError(null);
    setReceivedError(null);

    const trimmedRequester = requester.trim();
    const trimmedTitle = title.trim();
    let hasError = false;
    if (!trimmedRequester) {
      setRequesterError(t(lang, "tf.needRequester"));
      hasError = true;
    }
    if (!trimmedTitle) {
      setTitleError(t(lang, "tf.needTitle"));
      hasError = true;
    }
    if (!receivedOk) {
      setReceivedError(t(lang, "df.bad"));
      hasError = true;
    }
    if (hasError) return;

    // The body carries only the fields that have a value, plus received_at (always sent — the date
    // field always holds a value, defaulting to todayJst(); a submit refuses while it shows no date).
    // project/thinking are omitted entirely rather than sent as "", matching the API's TaskCreate shape.
    const body: TaskCreate = { requester: trimmedRequester, title: trimmedTitle, received_at: receivedAt };
    const trimmedProject = project.trim();
    if (trimmedProject) body.project = trimmedProject;
    const trimmedThinking = thinking.trim();
    if (trimmedThinking) body.thinking = trimmedThinking;

    setSubmitting(true);
    try {
      const created = await createTask.mutateAsync(body);
      onCreated(created);
    } catch (err) {
      if (err instanceof ValidationError) {
        const issue = err.issues[0];
        if (issue?.path === "requester") setRequesterError(issue.message);
        else if (issue?.path === "title") setTitleError(issue.message);
        else toast.error(issue?.message ?? t(lang, "tf.failed"));
      } else {
        toast.error(withDiag(t(lang, "tf.failed"), diagIdOf(err)));
      }
    } finally {
      setSubmitting(false);
    }
  }

  const L = {
    requester: t(lang, "tf.requester"), title: t(lang, "tf.name"), project: t(lang, "tf.project"),
    received: t(lang, "tf.received"), thinking: t(lang, "tf.thinking"),
  };
  return (
    <>
      <div onKeyDown={onKey}>
        <OvRows>
          <OvRow label={L.requester}>
            <Listbox free required ref={first} label={L.requester} value={requester} onChange={setRequester} disabled={submitting}
              options={(requestersQuery.data ?? []).map((r) => ({ value: r, label: r, hint: perRequester.has(r) ? tn(lang, "lb.task", perRequester.get(r)!) : undefined }))}
              create={{ label: (q) => t(lang, "tf.newRequester", { q }), onCreate: setRequester }} />
            {requesterError && <span role="alert" className="err">{requesterError}</span>}
          </OvRow>
          <OvRow label={L.title}>
            <input aria-label={L.title} value={title} onChange={(e) => setTitle(e.target.value)} required disabled={submitting} />
            {titleError && <span role="alert" className="err">{titleError}</span>}
          </OvRow>
          <OvRow label={L.project}>
            <input aria-label={L.project} value={project} onChange={(e) => setProject(e.target.value)} disabled={submitting} />
          </OvRow>
          <OvRow label={L.received}>
            <DateField label={L.received} className="num" value={receivedAt || null} onChange={(v) => setReceivedAt(v ?? "")} onValid={setReceivedOk} disabled={submitting} />
            {receivedError && <span role="alert" className="err">{receivedError}</span>}
          </OvRow>
          <OvRow label={L.thinking}>
            <textarea aria-label={L.thinking} value={thinking} onChange={(e) => setThinking(e.target.value)} rows={2} disabled={submitting} />
          </OvRow>
        </OvRows>
      </div>
      {/* in the body (it owns the state), still the window's last child: the bar sits where Window's actions would */}
      <ActionBar>
        <OvBtn disabled={submitting} onClick={onCancel}>{t(lang, "ov.cancel")}</OvBtn>
        <OvBtn kind="primary" disabled={submitting} hint="⌘↵" onClick={() => void handleSubmit()}>{t(lang, "ov.create")}</OvBtn>
      </ActionBar>
    </>
  );
}
