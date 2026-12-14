import { useMemo, useRef, useState } from "react";
import { NoteForm } from "../components/NoteForm";
import { currentWeek, todayJst, weekOfDate } from "../lib/jst";
import { t } from "../i18n/t";
import { useV2 } from "./context";
import { Window } from "./ov/Window";

const W = 560;

/** Where the panel sits: over the dock, centred like the old panel. An auto-hidden dock sits below the viewport
 *  (.dock.away): its home place instead (bottom 18px, v2.css). No dock (a test, the phone shell): null = centred. */
function dockAnchor(): DOMRect | null {
  const d = document.getElementById("dock")?.getBoundingClientRect();
  if (!d || !d.height) return null;
  const left = Math.max(0, (window.innerWidth - W) / 2), top = Math.min(d.top, window.innerHeight - 18 - d.height);
  return { left, right: left + W, top, bottom: top + d.height, width: W, height: d.height, x: left, y: top, toJSON() {} } as DOMRect;
}

/** The dock's 补记 (overlays §2.8): a non-modal B window — no glass, no scrim, the page stays usable — over the dock.
 *  The anchor is measured at each open (a snapshot: the dock auto-hides, and the panel must not follow it off screen)
 *  and kept through the close, so the exit plays where the panel was. Portalled at --z-window (30), so it sits above
 *  a drawer (26) too, and a TaskForm opened from its 案件 picker stacks above it, unclipped (the old .v2-note's
 *  transform + backdrop-filter trapped that dialog's fixed backdrop). Esc closes it only while focus is inside; a layer
 *  opened after it answers first. Shell keeps it mounted and flips `open`; the form mounts with the window. */
/** `date`: the day to prefill (a page's selected day); null = today. */
export function NotePanel({ open = true, date = null, onClose }: { open?: boolean; date?: string | null; onClose: () => void }) {
  const { lang } = useV2();
  const at = useRef<DOMRect | null>(null);
  const measured = useMemo(() => (open ? dockAnchor() : null), [open]);
  if (open) at.current = measured;
  // every open starts a fresh form, even one landing inside the last close's exit frames
  const [gen, setGen] = useState(0), [was, setWas] = useState(open);
  if (open !== was) { setWas(open); if (open) setGen((g) => g + 1); }
  return (
    <Window open={open} modal={false} onClose={onClose} label={t(lang, "nav.note")} title={t(lang, "nav.note")} className="v2-note"
      anchor={at.current} width={W} initialFocus={() => document.querySelector<HTMLElement>(".v2-note .nf-text")}>
      <NoteForm key={gen} initialDate={date ?? todayJst()} week={date ? weekOfDate(date) : currentWeek()} directoryFilterActive={false} onClose={onClose} />
    </Window>
  );
}
