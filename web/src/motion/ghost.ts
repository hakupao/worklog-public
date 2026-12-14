import { d, DUR, EASE, reduced } from "./tokens";

/** cloneNode leaves canvases blank (里 is all canvas): copy each bitmap into the clone's matching canvas. */
export function copyCanvases(src: Element, dst: Element): void {
  const a = src.querySelectorAll("canvas"), b = dst.querySelectorAll("canvas");
  a.forEach((c, i) => {
    const g = b[i];
    if (!g || !c.width || !c.height) return;
    g.width = c.width; g.height = c.height;
    try { g.getContext("2d")?.drawImage(c, 0, 0); } catch { /* a tainted or lost context: that cell fades blank */ }
  });
}

/** T1 exit (§3) for a popover that unmounts at once (Listbox / DatePanel have no presence): a detached copy of its
 *  last frame — inline position kept, so it lands where it was, LED cells included, nothing inside replaying its
 *  entrance, inert and hidden from readers — fades out over `tap`, then goes. */
export function ghostOut(el: HTMLElement | null): void {
  if (!el || reduced() || typeof el.animate !== "function") return;
  const g = el.cloneNode(true) as HTMLElement;
  copyCanvases(el, g);
  g.removeAttribute("id"); g.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
  g.querySelectorAll<HTMLElement>("*").forEach((n) => { n.style.animation = "none"; });
  g.setAttribute("aria-hidden", "true"); g.setAttribute("inert", "");
  g.style.pointerEvents = "none"; g.style.animation = "none";
  document.body.appendChild(g);
  const a = g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: d(DUR.tap), easing: EASE.out, fill: "forwards" });
  a.finished.then(() => g.remove(), () => g.remove());
}

type Box = { left: number; top: number; width: number; height: number };
export type GhostAt = { g: HTMLElement; parent: Element; next: Node | null; r: Box };

/** Ghosts of removed content (§8), placed in one batch: each `g` is inserted where its content was (inside `parent`,
 *  so its styles still apply), absolutely at the viewport box `r`. All are inserted at 0 / 0 first, then one probe per
 *  parent is measured (one layout for the batch, which covers any positioned ancestor or transform), then each is
 *  moved into place. Inert and hidden from readers; its row ids and task marks are renamed / dropped, so a lookup by
 *  data-id (a drawer's return focus) or a task highlight never finds a ghost. */
export function placeGhosts(list: GhostAt[]): void {
  for (const { g, parent, next, r } of list) {
    g.setAttribute("aria-hidden", "true"); g.setAttribute("data-ghost", ""); g.setAttribute("inert", "");
    for (const n of [g, ...g.querySelectorAll<HTMLElement>("[id], [tabindex], [data-id], [data-task]")]) {
      n.removeAttribute("id"); n.removeAttribute("tabindex"); n.removeAttribute("data-task");
      const id = n.getAttribute("data-id");
      if (id !== null) { n.removeAttribute("data-id"); n.setAttribute("data-ghost-id", id); }
    }
    Object.assign(g.style, { position: "absolute", left: "0px", top: "0px", width: `${r.width}px`, height: `${r.height}px`, margin: "0", boxSizing: "border-box", pointerEvents: "none" });
    parent.insertBefore(g, next && next.parentNode === parent ? next : null);
  }
  const origin = new Map<Element, DOMRect>();
  for (const { g, parent } of list) if (!origin.has(parent)) origin.set(parent, g.getBoundingClientRect());
  for (const { g, parent, r } of list) {
    const o = origin.get(parent)!;
    g.style.left = `${r.left - o.left}px`; g.style.top = `${r.top - o.top}px`;
  }
}

/** A ghost fades out (a removed row over `quick`; a canvas ghost over `base`, sliding to `to`), then goes. */
export function fadeGhost(g: HTMLElement, to = "none", ms: number = DUR.quick): void {
  g.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: to }], { duration: d(ms), easing: EASE.in, fill: "forwards" })
    .finished.then(() => g.remove(), () => g.remove());
}

/** Content leaving from the flow (§9: an in-line popover, an edit field, a status, a drawer's body): a copy of it stays
 *  in its place — inside the same parent, so its styles still apply — and fades over `ms`, then goes. Called while the
 *  element is still laid out (an event handler, or a deleted component's layout cleanup). The copy keeps form values
 *  and scroll offsets, replays no CSS animation and takes no live-region role. Nothing under reduced motion, without
 *  WAAPI, or for an element with no box. */
export function ghostAt(el: Element | null | undefined, ms: number): void {
  if (!(el instanceof HTMLElement) || reduced() || typeof el.animate !== "function" || !el.isConnected || !el.parentElement) return;
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) return;
  const g = el.cloneNode(true) as HTMLElement;
  copyCanvases(el, g);
  const src = [el, ...el.querySelectorAll<HTMLElement>("*")], dst = [g, ...g.querySelectorAll<HTMLElement>("*")];
  dst.forEach((n) => { n.style.animation = "none"; });
  src.forEach((n, i) => { if (n instanceof HTMLInputElement || n instanceof HTMLTextAreaElement) (dst[i] as HTMLInputElement).value = n.value; });
  for (const n of [g, ...g.querySelectorAll("[aria-live], [role=status], [role=alert]")]) {
    n.removeAttribute("aria-live");
    if (n === g || /^(status|alert)$/.test(n.getAttribute("role") ?? "")) n.removeAttribute("role");
  }
  placeGhosts([{ g, parent: el.parentElement, next: el.nextSibling, r: { left: r.left, top: r.top, width: r.width, height: r.height } }]);
  src.forEach((n, i) => { if (n.scrollTop) dst[i].scrollTop = n.scrollTop; });
  fadeGhost(g, "none", ms);
}

/** A canvas about to be redrawn for a swap (§8): its old bitmap stays on top as a ghost that slides 16px toward −dir
 *  and fades, while the canvas itself comes in from +dir (dir 0: the ghost only fades), both over `base`. */
export function canvasGhost(el: HTMLCanvasElement, dir: -1 | 0 | 1): void {
  if (reduced() || !el.width || !el.height || !el.parentElement || typeof el.animate !== "function") return;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const g = document.createElement("canvas");
  g.width = el.width; g.height = el.height;
  try { g.getContext("2d")?.drawImage(el, 0, 0); } catch { return; }
  placeGhosts([{ g, parent: el.parentElement, next: el.nextSibling, r }]);
  fadeGhost(g, dir ? `translateX(${-dir * 16}px)` : "none", DUR.base);
  if (dir) el.animate([{ transform: `translateX(${dir * 16}px)` }, { transform: "none" }], { duration: d(DUR.base), easing: EASE.out });
}
