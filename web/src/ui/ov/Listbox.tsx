import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { createPortal } from "react-dom";
import { t } from "../../i18n/t";
import { isComposingEvent } from "../../lib/ime";
import { useV2 } from "../context";
import { ghostOut } from "../../motion/ghost";
import { pushLayer } from "./layers";
import { EDGE, usePopPlace } from "./place";

export interface ListOption<V> { value: V; label: string; hint?: string /* right-aligned, e.g. "3 件" */; }
export interface ListboxProps<V> {
  value: V | null; options: ListOption<V>[]; onChange: (v: V) => void;
  label: string;                       // aria-label
  placeholder?: string;
  filterable?: boolean;                // default true when options.length > 7
  create?: { label: (q: string) => string; onCreate: (q: string) => void };  // last row 「＋ 新增「q」」
  onExit?: () => void;                 // same meaning as TaskSelect.onExit (Esc / blur without change / re-pick)
  disabled?: boolean;
  free?: boolean;                      // datalist mode: the typed text itself is a valid value (依頼元)
  /** on the field's box (the sites' own hooks: .task-select, .pl-pick, .add) */
  className?: string;
  title?: string;
  required?: boolean;                  // aria-required (TaskForm's 依頼元; checked by the form, not the browser)
  /** the input (initial focus in TaskForm, focus moves in TaskDrawer) */
  ref?: Ref<HTMLInputElement>;
}

const MIN_W = 200;   // the popup: at least the field (and 200px) wide, else as wide as its rows (CSS caps it)
type Row<V> = { kind: "opt"; o: ListOption<V> } | { kind: "new"; q: string };

/** The one custom dropdown (spec §2.3, C3): replaces every native select and datalist. The field is an input with
 *  role=combobox; the popup is portalled to <body> (a drawer or window never clips it) at --z-popover, placed under the
 *  field, flipped above when there is no room, clamped into the viewport, and on the layer stack while open (an
 *  enclosing Window's outside test and Esc both see it as above). Rows never take focus (aria-activedescendant), and a
 *  press on one is mousedown-prevented, so a pick is never preceded by the field's blur — blur means "left".
 *  Esc: an open popup closes first (stopped there, so the drawer / window around it stays); a closed one calls onExit
 *  (stopped) or, with no onExit, reaches the parent (a window's Esc). Enter with nothing to pick reaches the parent too
 *  (TaskForm's submit, TaskDrawer's add). IME composition keys are the IME's. Motion: a short fade-in, no afterglow,
 *  no exit (it unmounts at once — a list must not linger over what it just filled). */
export function Listbox<V extends string | number | null>(p: ListboxProps<V>) {
  const { lang } = useV2();
  const uid = useId(), listId = `${uid}-lb`, optId = (i: number) => `${uid}-o${i}`;
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState<string | null>(null);     // the typed filter; null = not typing (the field shows the value)
  const [active, setActive] = useState(-1);
  const field = useRef<HTMLInputElement | null>(null), pop = useRef<HTMLDivElement>(null);
  const composing = useRef(false), done = useRef(false);

  const filterable = p.free || (p.filterable ?? p.options.length > 7);
  const selected = p.options.find((o) => o.value === p.value);
  const text = p.free ? String(p.value ?? "") : open && q !== null ? q : (selected?.label ?? "");
  const query = (p.free ? text : (q ?? "")).trim();
  const ql = query.toLowerCase();
  const shown = ql ? p.options.filter((o) => o.label.toLowerCase().includes(ql)) : p.options;
  // the create row: only when nothing matches the query exactly; in free mode only for a non-empty query (adding ""
  // means nothing), elsewhere also with no query (TaskSelect's ＋ 新建案件… is always offered)
  const withNew = !!p.create && !p.options.some((o) => o.label === query) && (!p.free || query !== "");
  const rows: Row<V>[] = [...shown.map((o) => ({ kind: "opt" as const, o })), ...(withNew ? [{ kind: "new" as const, q: query }] : [])];

  const close = () => { setOpen(false); setQ(null); setActive(-1); };
  const cur = () => rows.findIndex((r) => r.kind === "opt" && r.o.value === p.value);
  /** opens on row i; "cur" = on the current value (none in free mode: typing there is the value, not a row) */
  const openAt = (i: number | "cur") => {
    if (p.disabled) return;
    setOpen(true);
    setActive(i === "cur" ? (p.free ? -1 : cur()) : i);
  };
  const finish = (f: () => void) => { done.current = true; close(); f(); };
  const pick = (r: Row<V>) => {
    if (r.kind === "new") return finish(() => p.create!.onCreate(r.q));
    if (!p.free && r.o.value === p.value) return finish(() => p.onExit?.());   // re-pick: nothing to send, just leave
    finish(() => p.onChange(r.o.value));
  };

  useEffect(() => { if (p.disabled && open) close(); }, [p.disabled, open]);
  // on the layer stack while open: the enclosing window's Esc / outside press see the popup as above it
  useLayoutEffect(() => {
    if (!open || !pop.current) return;
    const el = pop.current, off = pushLayer(el);
    return () => { off(); ghostOut(el); };     // T1: a fade-out copy of the last frame (motion/ghost)
  }, [open]);
  // placed by the shared popover rule (place.ts): under the field box (as drawn), at least the field (and 200px) wide
  const pos = usePopPlace(open, pop, () => {
    const f = field.current;
    if (!f) return null;
    const wrap = f.parentElement!.getBoundingClientRect();          // the .ov-cb box (the field as drawn)
    return wrap.width ? wrap : f.getBoundingClientRect();
  }, (box, vw) => Math.min(Math.max(box.width, MIN_W), vw - 2 * EDGE), [rows.length]);
  // the active row stays in view (jsdom has no scrollIntoView)
  useEffect(() => { if (open && active >= 0) document.getElementById(optId(active))?.scrollIntoView?.({ block: "nearest" }); }, [open, active]); // eslint-disable-line react-hooks/exhaustive-deps

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (isComposingEvent(e, composing.current)) return;            // ↵ / Esc that confirm or cancel a reading
    const n = rows.length, stop = () => { e.preventDefault(); e.stopPropagation(); };
    switch (e.key) {
      case "ArrowDown": case "ArrowUp":
        stop();
        if (!open) { const c = cur(); return openAt(c >= 0 ? c : e.key === "ArrowDown" ? 0 : n - 1); }
        if (n) setActive((a) => (e.key === "ArrowDown" ? (a + 1) % n : a <= 0 ? n - 1 : a - 1));
        return;
      case "Home": case "End":
        if (!open || !n) return;
        stop(); setActive(e.key === "Home" ? 0 : n - 1);
        return;
      case "Enter":
        if (open && active >= 0 && rows[active]) { stop(); pick(rows[active]); return; }
        if (open) close();
        return;                                                       // nothing to pick: the parent's (submit / add)
      case " ":
        if (!open && !filterable) { stop(); openAt("cur"); }
        return;
      case "Escape":
        if (open) { stop(); close(); return; }
        if (p.onExit) { stop(); done.current = true; p.onExit(); }
        return;                                                       // no onExit: the enclosing window's Esc
      case "Tab":
        if (open && p.free && active >= 0 && rows[active]) pick(rows[active]);
        else if (open) close();
        return;                                                       // focus moves on as usual
    }
  }

  const setRef = (el: HTMLInputElement | null) => {
    field.current = el;
    const r = p.ref;
    if (typeof r === "function") r(el); else if (r) (r as { current: HTMLInputElement | null }).current = el;
  };
  return (
    // the whole box toggles (its ▾ and padding too, as a native select's arrow does); a click inside the portalled
    // popup bubbles here through the React tree and is not the box's
    <span className={p.className ? `ov-cb ${p.className}` : "ov-cb"} title={p.title} data-open={open || undefined}
      // a press on the ▾ or the padding must not take focus off the input: its blur would be "left" (onExit), and a
      // drawer's picker would close instead of opening its list. The input's own press keeps its caret.
      onMouseDown={(e) => { if (e.target !== field.current && e.currentTarget.contains(e.target as Node)) e.preventDefault(); }}
      onClick={(e) => {
        if (p.disabled || !e.currentTarget.contains(e.target as Node)) return;
        field.current?.focus();
        if (open) close(); else openAt("cur");
      }}>
      <input ref={setRef} role="combobox" aria-label={p.label} aria-required={p.required || undefined} aria-expanded={open} aria-haspopup="listbox"
        aria-controls={open ? listId : undefined} aria-autocomplete={filterable ? "list" : "none"}
        aria-activedescendant={open && active >= 0 ? optId(active) : undefined}
        value={text} placeholder={p.placeholder} readOnly={!filterable} disabled={p.disabled} autoComplete="off" spellCheck={false}
        onChange={(e) => {
          done.current = false;
          if (p.free) p.onChange(e.target.value as V); else setQ(e.target.value);
          setOpen(!p.disabled);
          setActive(p.free ? -1 : 0);
        }}
        onFocus={(e) => { done.current = false; if (!p.free && filterable) e.currentTarget.select(); }}
        onBlur={() => { close(); if (!done.current) p.onExit?.(); }}
        onKeyDown={onKey}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} />
      <span className="ch" aria-hidden="true">▾</span>
      {open && createPortal(
        <div ref={pop} className="ov-lb" style={pos ?? { visibility: "hidden" }} onMouseDown={(e) => e.preventDefault()}>
          {filterable && <div className="q" aria-hidden="true"><span className="qt">{query}</span><span className="hint">{t(lang, "lb.keys")}</span></div>}
          <ul id={listId} role="listbox" aria-label={p.label}>
            {rows.map((r, i) => r.kind === "new"
              ? <li key="__new" id={optId(i)} role="option" aria-selected={false} className={`it add${i === active ? " on" : ""}`}
                  onMouseMove={() => setActive(i)} onClick={() => pick(r)}>{p.create!.label(r.q)}</li>
              : <li key={`${i}-${String(r.o.value)}`} id={optId(i)} role="option" aria-selected={r.o.value === p.value}
                  className={`it${i === active ? " on" : ""}`} title={r.o.label} onMouseMove={() => setActive(i)} onClick={() => pick(r)}>
                  <span className="t">{r.o.label}</span>{r.o.hint && <span className="n">{r.o.hint}</span>}
                </li>)}
            {!rows.length && <li className="none" role="presentation">{t(lang, "lb.none")}</li>}
          </ul>
        </div>,
        document.body,
      )}
    </span>
  );
}
