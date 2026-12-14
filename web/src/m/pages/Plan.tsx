// web/src/m/pages/Plan.tsx
import { useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { useDayPlan } from "../../api/queries";
import { isComposingEvent } from "../../lib/ime";
import { todayJst } from "../../lib/jst";
import { useExpand } from "../../motion/expand";
import { useLayoutFlip } from "../../motion/flip";
import { t } from "../../i18n/t";
import { addDays, mdOf } from "../../predict/time";
import { replaceHash } from "../../route";
import { useV2 } from "../../ui/context";
import { daySwapIntent, useDaySwap } from "../anim/day";
import { relWord, stepDay } from "../format";
import { mHref, type MRoute } from "../route";
import { DotBar } from "../ui/dots";
import { DayNav } from "../ui/DayNav";
import { Empty, ErrorState, Loading } from "../ui/State";
import { useSwipe } from "../ui/swipe";
import { usePlanActions } from "./planActions";
import { PlanRow } from "./PlanRow";
import { PlanSheet } from "./PlanSheet";

/** 计划 (spec §5, M4): one day's plan, editable; back without limit, forward up to today + 7. */
export function Plan({ route }: { route: MRoute }) {
  const { lang } = useV2();
  const today = todayJst(), max = addDays(today, 7);
  const date = route.param && route.param <= max ? route.param : today;
  const q = useDayPlan(date);
  const act = usePlanActions(date);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false), adding = useRef(false);
  const go = (d: 1 | -1) => { const n = stepDay(date, d, undefined, max); if (!n) return; setEditing(null); daySwapIntent(d); replaceHash(mHref("plan", n === today ? null : n)); };
  const swipe = useSwipe(go);
  const items = useMemo(() => [...(q.data?.items ?? [])].sort((a, b) => a.sort - b.sort || (a.id < b.id ? -1 : 1)), [q.data]);
  const done = items.filter((i) => i.final_status === "done").length;
  // another day's plan, kept while this one loads (设计 §6.1): shown, not touchable (its rows belong to that day)
  const stale = q.isPlaceholderData;
  const editItem = stale ? null : items.find((i) => i.id === editing) ?? null;
  const dayWord = relWord(date, today, lang) || mdOf(date);
  // MD (设计 §6.2): the new day's rows come in from the side the day was turned to
  const stack = useRef<HTMLDivElement>(null), grp = useRef<HTMLElement>(null);
  useDaySwap(stack, date, q.data !== undefined && !stale);
  // MP2 (设计 §6.6): an item added or deleted moves the others and fades as a ghost (a tick does not reorder)

  useLayoutFlip(grp, [items.map((i) => `${i.id}:${i.final_status}`).join()]);

  const toggle = (id: string) => { navigator.vibrate?.(10); return act.toggle(id); };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const v = draft.trim();
    if (!v || adding.current) return;   // a second Enter / tap while the first POST is in flight would add the row twice
    adding.current = true;
    try {
      const r = await act.add(v);
      if (r) setDraft("");
    } finally { adding.current = false; }
    input.current?.focus();
  };
  // Enter that confirms an IME candidate (Safari: keyCode 229) must not submit the form.
  const keyDown = (e: KeyboardEvent<HTMLInputElement>) => { if (e.key === "Enter" && isComposingEvent(e, composing.current)) e.preventDefault(); };

  let body: ReactNode;
  if (q.error && q.data === undefined) body = <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  // a not-started day kept as placeholder would claim the new day is not started: the skeleton instead
  else if (q.data === undefined || (stale && q.data === null)) body = <Loading rows={4} />;
  else if (q.data === null) body = (
    <section className="m-grp" inert={stale}><Empty>
      <span>{t(lang, "m.plan.notStarted", { d: dayWord })}</span>
      <button type="button" className="m-btn" onClick={() => void act.start()}>{`[${t(lang, "m.plan.start", { d: dayWord })}]`}</button>
    </Empty></section>
  );
  else body = (
    <>
      {/* keyed by the day its rows belong to (the data's date, not the address's): a kept day stays the same section,
          another day's rows come in a new one, so the FLIP never takes a day change for removed rows */}
      <section key={q.data.date} ref={grp} className="m-grp" inert={stale}>
        {items.length === 0 ? <p className="m-note">{t(lang, "m.plan.empty")}</p>
          : items.map((it) => <PlanRow key={it.id} item={it} onToggle={() => toggle(it.id)} onOpen={() => setEditing(it.id)} />)}
      </section>
      {items.length > 0 && <div className="m-spark"><DotBar value={done} max={items.length} n={20} cell={9} /><span className="m-sn">{Math.round((done / items.length) * 100)}%</span></div>}
    </>
  );

  const sub = stale ? t(lang, "tl.updating") : q.data ? t(lang, "m.now.planDone", { d: done, n: items.length }) : "";
  return (
    <div ref={stack} className="m-stack" {...swipe}>
      <DayNav date={date} today={today} max={max} onGo={go} sub={sub} />
      {body}
      {/* outside the body, so it can open / fold between a started day and a not-started one (设计 §6.6) */}
      {q.data !== undefined && <Expanding open={q.data !== null}>{(box) => (
        <form ref={box} className="m-add" inert={stale} onSubmit={(e) => void submit(e)}>
          <input ref={input} className="m-input" value={draft} maxLength={200} enterKeyHint="done" placeholder={t(lang, "m.plan.add")} aria-label={t(lang, "m.plan.add")}
            onChange={(e) => setDraft(e.target.value)} onKeyDown={keyDown}
            onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} />
          <button type="submit" className="m-btn" disabled={!draft.trim()}>[{t(lang, "m.plan.addBtn")}]</button>
        </form>
      )}</Expanding>}
      {q.data && <p className="m-note">{t(lang, "m.plan.hint")}</p>}
      {editItem && <PlanSheet key={editItem.id} item={editItem} act={act} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** The add box's open / fold (useExpand), mounted only once the day's answer is known: the first answer shows as it
 *  is (a not-started day's first load does not flash a box that folds away); later changes open or fold it. */
function Expanding({ open, children }: { open: boolean; children: (ref: RefObject<HTMLFormElement | null>) => ReactNode }) {
  const ref = useRef<HTMLFormElement>(null);
  return useExpand(ref, open).mounted ? children(ref) : null;
}
