import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import type { StrKey } from "../i18n/strings";
import { t } from "../i18n/t";
import { navigate, pageMountedHere, watchPageChanges } from "../motion/page";
import { parseV2Route, type V2Page } from "../route";
import { toggleWorld } from "../world/transitions";
import { useV2 } from "./context";
import { Dock, dropHashOverride } from "./Dock";
import { installGlassPointer, refreshGlass } from "./glass";
import { Header } from "./Header";
import { getHoverTask, setHoverTask, subscribeHover } from "./hover";
import { closeNote, openNote, useNotePanel } from "./note";
import { NotePanel } from "./NotePanel";

/** True while the user types into a field: page shortcuts (W, Q, the 1–4 of 情境模拟) must not fire. */
export const isTypingTarget = (el: EventTarget | null) =>
  el instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);

export function Shell({ page, titleKey, children }: { page: V2Page; titleKey: StrKey; children: ReactNode }) {
  const { lang } = useV2();
  const hall = useRef<HTMLDivElement>(null);
  const note = useNotePanel();
  const lastNote = useRef<{ date: string | null }>({ date: null });
  if (note) lastNote.current = note;
  const shown = note ?? lastNote.current;

  useEffect(() => { document.title = `worklog · ${t(lang, titleKey)}`; }, [lang, titleKey]);

  // W / Q
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      if (e.key === "w" || e.key === "W") { dropHashOverride("world"); void toggleWorld(document.getElementById("wBtn")); }
      else if (e.key === "q" || e.key === "Q") hall.current?.classList.toggle("squint");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // linked focus: hovering a task lifts it everywhere on the page, the rest drops a tier. The hovered task
  // lives in ui/hover.ts so canvases that draw tasks (the run chart) can both set and follow it.
  useEffect(() => {
    const h = hall.current!;
    const paint = () => {
      const k = getHoverTask();
      h.classList.toggle("fx", !!k);
      h.querySelectorAll(".hl").forEach((e) => e.classList.remove("hl"));
      if (k) h.querySelectorAll(`[data-task="${CSS.escape(k)}"]`).forEach((e) => e.classList.add("hl"));
    };
    const off = subscribeHover(paint);
    const over = (e: PointerEvent) => setHoverTask(((e.target as Element).closest?.("[data-task]") as HTMLElement | null)?.dataset.task ?? null);
    const out = () => setHoverTask(null);
    h.addEventListener("pointerover", over);
    h.addEventListener("pointerleave", out);
    return () => { off(); h.removeEventListener("pointerover", over); h.removeEventListener("pointerleave", out); setHoverTask(null); };
  }, []);

  // page entrance (§5): navigate() slides the page in once it has mounted; a change it did not start (back /
  // forward, a typed address) plays only the entrance. Canvases ride in with the page (useCanvas handles late ones).
  const prevPage = useRef<V2Page | null>(null);
  useLayoutEffect(() => watchPageChanges(), []);
  useEffect(() => {
    pageMountedHere(page, prevPage.current);
    prevPage.current = page;
  }, [page]);

  // every in-app link to another page goes through navigate(): in-page links and the drawers (portalled to body,
  // so the listener is on document). Same-page links (other params) are left to the browser: no slide (§5).
  const pageRef = useRef(page);
  pageRef.current = page;
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href^="#/v2/"]') as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const href = a.getAttribute("href")!;
      if (parseV2Route(href).page === pageRef.current) return;
      e.preventDefault();
      navigate(href);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  useEffect(() => {
    const off = installGlassPointer();
    const id = requestAnimationFrame(refreshGlass);
    return () => { off(); cancelAnimationFrame(id); };
  }, []);

  return (
    <>
      <div ref={hall} className="v2-hall">
        <Header titleKey={titleKey} />
        <main className="v2-page">{children}</main>
      </div>
      <Dock page={page} onNote={() => openNote()} />
      {/* kept mounted through the close (its exit plays on the last day); a new day remounts it fresh */}
      <NotePanel key={shown.date ?? "today"} open={!!note} date={shown.date} onClose={closeNote} />
    </>
  );
}
