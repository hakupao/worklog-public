import { motion, reducedMotion } from "../led/motion";
import { rankDelay } from "../motion/tokens";

/** The ink moves that exist (motion §10: fixed — rise for the opening, slide for language, roll for data). */
export type InkMove = "rise" | "slide" | "roll" | "none";
// motion-exempt: the ink fx lengths below (design §2), speed-scaled through D()
const EO = "cubic-bezier(.23,1,.32,1)", EI = "cubic-bezier(.55,0,1,.45)";
const D = (ms: number) => ms / (motion.speed || 1);
const canAnimate = () => typeof Element !== "undefined" && typeof Element.prototype.animate === "function";
const target = new WeakMap<HTMLElement, string>();

export function changedMask(oldText: string, newText: string): boolean[] {
  const o = Array.from(oldText);
  return Array.from(newText).map((ch, k) => o[k] !== ch);
}

function chars(root: Element): HTMLSpanElement[] {
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), nodes: Text[] = [], out: HTMLSpanElement[] = [];
  while (tw.nextNode()) nodes.push(tw.currentNode as Text);
  for (const n of nodes) {
    const f = document.createDocumentFragment();
    for (const ch of Array.from(n.data)) { const s = document.createElement("span"); s.className = "ch"; s.textContent = ch; f.appendChild(s); out.push(s); }
    n.replaceWith(f);
  }
  return out;
}
function stage(el: HTMLElement, oldHTML: string) {
  const w = document.createElement("span"); w.className = "iw";
  while (el.firstChild) w.appendChild(el.firstChild);
  el.appendChild(w);
  const g = document.createElement("span"); g.className = "iw ink-ghost"; g.setAttribute("aria-hidden", "true"); g.innerHTML = oldHTML;
  el.appendChild(g);
  el.classList.add("swapping");
  return { w, g };
}
function done(el: HTMLElement, html: string, anims: Animation[]) {
  Promise.all(anims.map((a) => a.finished.catch(() => undefined))).then(() => {
    if (target.get(el) === html) { el.innerHTML = html; el.classList.remove("swapping"); }
  });
}
const textOf = (html: string) => { const t = document.createElement("span"); t.innerHTML = html; return t.textContent ?? ""; };

export function swap(el: HTMLElement, html: string, trig: "lang" | "data", fx?: InkMove): void {
  const old = target.get(el) ?? el.innerHTML;
  if (old === html) return;
  const eff: InkMove = reducedMotion() || !canAnimate() ? "none" : (fx ?? motion.ofx[trig]);
  if (canAnimate() && typeof el.getAnimations === "function") el.getAnimations({ subtree: true }).forEach((a) => a.cancel());
  target.set(el, html);
  el.innerHTML = html; el.classList.remove("swapping");
  if (eff === "none" || !old) return;
  const anims: Animation[] = [];
  if (eff === "slide") {
    const { w, g } = stage(el, old);
    anims.push(w.animate([{ transform: "translateY(85%)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: D(440), easing: EO }));
    anims.push(g.animate([{ transform: "none", opacity: 1 }, { transform: "translateY(-85%)", opacity: 0 }], { duration: D(320), easing: EI, fill: "forwards" }));
  } else if (eff === "roll") {                                // odometer: only the characters that changed roll
    const { w, g } = stage(el, old), nc = chars(w), oc = chars(g), mask = changedMask(textOf(old), textOf(html));
    nc.forEach((c, k) => {
      if (!mask[k]) { if (oc[k]) oc[k].style.visibility = "hidden"; return; }
      anims.push(c.animate([{ transform: "translateY(90%)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: D(380), delay: D(k * 22), easing: EO, fill: "backwards" }));
    });
    oc.forEach((c, k) => {
      if (c.style.visibility === "hidden") return;
      anims.push(c.animate([{ transform: "none", opacity: 1 }, { transform: "translateY(-90%)", opacity: 0 }], { duration: D(300), delay: D(k * 22), easing: EI, fill: "both" }));
    });
  }
  done(el, html, anims);
}

export function enter(els: Element[], fx?: InkMove): void {
  const eff: InkMove = reducedMotion() || !canAnimate() ? "none" : (fx ?? motion.ofx.load);
  if (eff !== "rise") return;
  const shown = els.filter((e) => (e as HTMLElement).offsetParent !== null || e.tagName === "CANVAS");
  // row order (§5): rankDelay's stagger, at most 180ms (it was up to ~770ms by screen position); already speed-scaled
  for (const el of shown) rankDelay(el, (ms) => el.animate([{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }],
    { duration: D(480), delay: ms, easing: EO, fill: "backwards" }));
}
