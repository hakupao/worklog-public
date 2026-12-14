import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { createPortal } from "react-dom";
import { t } from "../../i18n/t";
import { todayJst } from "../../lib/jst";
import { isComposingEvent } from "../../lib/ime";
import { useV2 } from "../context";
import { DatePanel, inMonth, parseYmd, stepDate } from "./DatePanel";
import { ghostOut } from "../../motion/ghost";
import { pushLayer } from "./layers";
import { usePopPlace } from "./place";

export interface DateFieldProps {
  value: string | null;                // "YYYY-MM-DD"
  onChange: (v: string | null) => void;
  label: string; min?: string; max?: string; clearable?: boolean; disabled?: boolean;
  /** on the field's box (the sites' own hooks: num, inp, is-error, inline-edit__field) */
  className?: string;
  /** the input (InlineEdit focuses and selects it) */
  ref?: Ref<HTMLInputElement>;
  /** keys DateField does not consume (a closed field's valid ↵, Esc with nothing to undo): NoteForm's ↵-submit,
   *  InlineEdit's save / cancel */
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  /** after the field's own blur; `ok` = what it shows is a date (or a clearable empty) — InlineEdit saves only then */
  onBlur?: (ok: boolean) => void;
  /** what the field shows is a date (or a clearable empty), on every change: a form's submit refuses while false
   *  (the value it holds is then only the last parsed one) */
  onValid?: (ok: boolean) => void;
}

/** The one date field (spec §2.4): typeable "YYYY-MM-DD" (1-digit month / day accepted, zero-padded on blur), so the
 *  keyboard path of the native input it replaces stays; the ▦ button (or ↓ in the field) opens DatePanel. A typed
 *  date commits as soon as it parses — as a native date input fires once its segments are whole — so a parent's
 *  ↵-submit or blur-save never reads a stale value. A draft that is no date is never sent: on blur / ↵ it is marked
 *  aria-invalid (↵ consumed, so no submit of the last good value), and Esc puts the last good value back (an Esc
 *  that only does that is consumed; one over a valid draft — already sent — is the parent's, as before).
 *  The panel follows Listbox: portalled to <body> at --z-popover on the layer stack, placed by place.ts, presses on it
 *  mousedown-prevented, focus never leaves the input (aria-activedescendant names the keyboard's day). Esc: open panel
 *  → close it; a draft that is no date → undo it; else the parent's (a window's / drawer's Esc). IME composition keys are the IME's. */
export function DateField(p: DateFieldProps) {
  const { lang } = useV2();
  const uid = useId(), gridId = `${uid}-dp`;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);   // the typed text; null = showing the value
  const [invalid, setInvalid] = useState(false);
  const [month, setMonth] = useState("");
  const [active, setActive] = useState<string | null>(null);
  const field = useRef<HTMLInputElement | null>(null), pop = useRef<HTMLDivElement>(null), composing = useRef(false);

  const inRange = (d: string) => (p.min === undefined || d >= p.min) && (p.max === undefined || d <= p.max);
  const dateOf = (s: string) => { const d = parseYmd(s); return d && inRange(d) ? d : null; };
  const ok = (s: string) => (s.trim() === "" ? !!p.clearable : dateOf(s) !== null);

  const close = () => { setOpen(false); setActive(null); };
  const openPanel = () => {
    if (p.disabled) return;
    const d = (draft !== null ? dateOf(draft) : null) ?? p.value ?? todayJst();
    setActive(d); setMonth(d.slice(0, 7)); setOpen(true);
  };
  const pick = (d: string | null) => {
    close(); setDraft(null); setInvalid(false); p.onValid?.(true);
    if (d !== p.value) p.onChange(d);
  };
  const moveTo = (d: string) => { setActive(d); setMonth(d.slice(0, 7)); };

  useEffect(() => { if (p.disabled && open) close(); }, [p.disabled, open]);
  useLayoutEffect(() => {
    if (!open || !pop.current) return;
    const el = pop.current, off = pushLayer(el);
    return () => { off(); ghostOut(el); };     // T1: a fade-out copy of the last frame (motion/ghost)
  }, [open]);
  // under the field box as drawn (the .ov-cb span; the input itself when the box has no width), as Listbox
  const pos = usePopPlace(open, pop, () => {
    const f = field.current;
    if (!f) return null;
    const wrap = f.parentElement!.getBoundingClientRect();
    return wrap.width ? wrap : f.getBoundingClientRect();
  }, () => 0, [month]);

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (isComposingEvent(e, composing.current)) return;            // ↵ / Esc that confirm or cancel a reading
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (open && active) {
      const next = stepDate(active, e.key);
      if (next) { stop(); moveTo(next); return; }
      if (e.key === "Enter") { stop(); if (inRange(active)) pick(active); return; }
      if (e.key === "Escape") { stop(); close(); return; }
      // today (Home or t, within min/max) and clear (Delete / Backspace with nothing typed) from the keyboard too
      if (e.key === "Home" || e.key === "t") { stop(); const d = todayJst(); if (inRange(d)) moveTo(d); return; }
      if ((e.key === "Delete" || e.key === "Backspace") && p.clearable && !draft) { stop(); pick(null); return; }
      if (e.key === "Tab") close();
    } else {
      if (e.key === "ArrowDown") { stop(); openPanel(); return; }
      if (e.key === "Enter" && draft !== null) {
        if (!ok(draft)) { stop(); setInvalid(true); return; }
        setDraft(null);                                             // already committed: show it normalized
      }
      if (e.key === "Escape" && draft !== null) {
        setDraft(null); setInvalid(false); p.onValid?.(true);
        if (!ok(draft)) { stop(); return; }                         // undo a draft that is no date: it was never sent
      }                                                             // a valid one is already sent: Esc is the parent's
    }
    p.onKeyDown?.(e);
  }

  const setRef = (el: HTMLInputElement | null) => {
    field.current = el;
    const r = p.ref;
    if (typeof r === "function") r(el); else if (r) (r as { current: HTMLInputElement | null }).current = el;
  };
  return (
    <span className={p.className ? `ov-cb ov-df ${p.className}` : "ov-cb ov-df"} data-open={open || undefined}
      // a press on the button or the padding must not blur the input (InlineEdit's blur-save, a form's commit)
      onMouseDown={(e) => { if (e.target !== field.current && e.currentTarget.contains(e.target as Node)) e.preventDefault(); }}>
      <input ref={setRef} aria-label={p.label} aria-invalid={invalid || undefined} aria-haspopup="grid" aria-expanded={open}
        aria-controls={open ? gridId : undefined} aria-activedescendant={open && active ? `${gridId}-${active}` : undefined}
        value={draft ?? p.value ?? ""} placeholder="YYYY-MM-DD" inputMode="numeric" disabled={p.disabled} autoComplete="off" spellCheck={false}
        onChange={(e) => {
          const s = e.target.value;
          setDraft(s); setInvalid(false); p.onValid?.(ok(s));
          if (s.trim() === "") { if (p.clearable && p.value !== null) p.onChange(null); return; }
          const d = dateOf(s);
          if (!d) return;
          if (d !== p.value) p.onChange(d);
          if (open) moveTo(d);
        }}
        onBlur={() => {
          close();
          const good = draft === null || ok(draft);
          if (draft !== null) { if (good) setDraft(null); else setInvalid(true); }
          p.onBlur?.(good);
        }}
        onKeyDown={onKey}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} />
      <button type="button" className="cal" tabIndex={-1} aria-label={t(lang, "df.open")} disabled={p.disabled}
        onClick={() => { field.current?.focus(); if (open) close(); else openPanel(); }}>▦</button>
      {open && createPortal(
        <div ref={pop} id={gridId} className="ov-dp" style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }}
          onMouseDown={(e) => e.preventDefault()}>
          <DatePanel value={p.value} month={month} active={active} idBase={gridId} min={p.min} max={p.max} clearable={p.clearable}
            onPick={pick} onMonth={(m) => { setMonth(m); if (active) setActive(inMonth(active, m)); }} />
        </div>,
        document.body,
      )}
    </span>
  );
}
