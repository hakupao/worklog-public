import { placeGhosts, type GhostAt } from "../../motion/ghost";

/** What a copy of `el` in its place needs, read without writing anything (a batch can read every element first, then
 *  insert them all at once: 设计 §3). The copy is a deep clone with no CSS animation inside; it keeps the element's top
 *  border width (right after its element, a copy matches sibling rules the element did not, such as .m-row+.m-row) and
 *  the typed values of its inputs, which cloneNode drops. Null for an element with no box or no parent. */
export function ghostSpec(el: HTMLElement): GhostAt | null {
  const r = el.getBoundingClientRect();
  if ((!r.width && !r.height) || !el.parentElement) return null;
  const g = el.cloneNode(true) as HTMLElement;
  g.querySelectorAll<HTMLElement>("*").forEach((n) => { n.style.animation = "none"; });
  g.style.borderTopWidth = getComputedStyle(el).borderTopWidth;
  const src = el.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea");
  const dst = g.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea");
  src.forEach((n, i) => { if (dst[i]) dst[i].value = n.value; });
  // a copy is not announced: no live region, no status / alert role (as motion/ghost.ts ghostAt)
  for (const n of [g, ...g.querySelectorAll("[aria-live], [role=status], [role=alert]")]) {
    n.removeAttribute("aria-live");
    if (/^(status|alert)$/.test(n.getAttribute("role") ?? "")) n.removeAttribute("role");
  }
  return { g, parent: el.parentElement, next: el.nextSibling, r: { left: r.left, top: r.top, width: r.width, height: r.height } };
}

/** An inert copy of `el` placed where it is (hidden from readers), for an exit after `el` is gone or changed.
 *  `fixed`: the copy is pinned to the viewport box instead (a whole page leaving, 设计 §4.1). An absolute copy of a
 *  long page scrolled down keeps the document tall while it fades, so a short page coming in shows the copy over blank
 *  space and the scroll snaps after it; a fixed one takes no room. It stays in the same parent, so it still paints
 *  under the sticky top bar and the fixed tab bar (both have a z-index, the copy none). Assumes no ancestor of `el`
 *  (html.m, body, #root, .m-app) has a transform, filter, contain or will-change: any of those would make the fixed
 *  copy position against that ancestor instead of the viewport. */
export function ghostOf(el: HTMLElement, { fixed = false }: { fixed?: boolean } = {}): HTMLElement | null {
  const s = ghostSpec(el);
  if (!s) return null;
  placeGhosts([s]);
  if (fixed) Object.assign(s.g.style, { position: "fixed", left: `${s.r.left}px`, top: `${s.r.top}px` });
  return s.g;
}

/** The copy goes when its animation ends, finished or cancelled. */
export const dropAfter = (a: Animation, g: Element): void => { a.finished.then(() => g.remove(), () => g.remove()); };
