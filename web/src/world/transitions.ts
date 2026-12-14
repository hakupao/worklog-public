import { flushSync } from "react-dom";
import { cl, eio, lerp } from "../led/ease";
import { pairSlots } from "../led/fx";
import { slots, type Slot } from "../led/registry";
import { dpr, sprite } from "../led/sprite";
import { degrade } from "../motion/perf";
import { d, EASE, reduced } from "../motion/tokens";
import type { World, WorldFx } from "../prefs/types";
import { applyWorld, getWorld } from "./store";

let busy = false;
let persist: (w: World) => void = () => {};
let worldFxSource: () => WorldFx = () => "scan";
export const setWorldPersist = (fn: (w: World) => void) => { persist = fn; };
export const setWorldFxSource = (fn: () => WorldFx) => { worldFxSource = fn; };
export const isWorldBusy = () => busy;
/** What rebuilds on the new world inside the VT update callback (EChart: "the new theme's option is set"); the
 *  callback waits for it, capped, so the new snapshot already shows it (design §7). Register only while
 *  isWorldSettling(): busy also covers the 820 / 1300ms animation after the snapshot, when nobody waits. */
export const vtWait = new Set<Promise<void>>();
let settling = false;
export const isWorldSettling = () => settling;
export function __resetWorldForTests() { busy = false; settling = false; persist = () => {}; worldFxSource = () => "scan"; vtWait.clear(); }

const H = () => document.documentElement;
const raf = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const apply = (w: World) => flushSync(() => applyWorld(w));
function ensure(id: string) { if (!document.getElementById(id)) { const d = document.createElement("div"); d.id = id; document.body.appendChild(d); } }

type VT = { ready: Promise<void>; finished: Promise<void>; updateCallbackDone?: Promise<void> };
type StartVT = (cb: () => void | Promise<void>) => VT;
const startOf = () => (document as unknown as { startViewTransition?: StartVT }).startViewTransition;
const W1_MS = 820, W3_REVEAL_MS = 640, W3_MS = 1300, SETTLE_MS = 300;   // motion-exempt: design §7's own lengths (W1, W3 circle, W3 dots, ECharts wait); W1–W3 go through d()
const diagOf = () => Math.hypot(window.innerWidth, window.innerHeight);

/** The VT update callback: switch, then let the boards' own world redraws land (a macrotask), then wait for whatever
 *  registered in vtWait (ECharts) so the new snapshot already has the new world. 300ms is the whole callback's budget
 *  (the page is frozen meanwhile), counted from entry: the switch's own render time comes out of it. */
const update = (to: World) => async () => {
  const t0 = performance.now();
  vtWait.clear(); settling = true;
  try {
    apply(to);
    await new Promise((r) => setTimeout(r, 0));
    const all = [...vtWait], left = SETTLE_MS - (performance.now() - t0);
    if (all.length && left > 0) await Promise.race([Promise.all(all), new Promise((r) => setTimeout(r, left))]);
  } finally { settling = false; vtWait.clear(); }
};

/** W1 快扫: a band in the colour of the world it brings sweeps down over 820ms, a 120px tail above it and the old page
 *  dimmed 40px ahead (CSS), revealing the new world. */
async function vt(to: World) {
  const start = startOf();
  ensure("wbeam");
  if (typeof start !== "function") { apply(to); return; }
  const beam = document.getElementById("wbeam")!;
  beam.style.setProperty("--beam", to === "omote" ? "#5fd4e0" : "#ffb547");   // before both snapshots, so they match
  H().classList.add("vt-scan");
  let tr: VT | undefined;
  try {
    tr = start.call(document, update(to));
    try { await tr.ready; } catch { return; }
    const dd = d(W1_MS), vh = window.innerHeight;
    const A = (k: PropertyIndexedKeyframes, pe: string) => H().animate(k, { fill: "both", duration: dd, easing: EASE.inOut, pseudoElement: pe });
    A({ clipPath: ["inset(0 0 100% 0)", "inset(0 0 0% 0)"] }, "::view-transition-new(root)");
    A({ transform: ["translateY(-4px)", `translateY(${vh}px)`] }, "::view-transition-group(wbeam)");
    try { await tr.finished; } catch { /* a skipped transition still completed the switch */ }
  } finally {
    // a skipped transition still runs its callback: clean up only once the switch is in
    await tr?.updateCallbackDone?.catch(() => undefined);
    H().classList.remove("vt-scan");
    beam.style.removeProperty("--beam");
  }
}

type P = { x: number; y: number; c: string; a?: number; r?: number; g?: number };
const fontOf = (cs: CSSStyleDeclaration) => `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
const hex = (c: string) => { const m = c.match(/\d+(\.\d+)?/g); return m ? "#" + m.slice(0, 3).map((v) => (+v | 0).toString(16).padStart(2, "0")).join("") : c; };
const inView = (r: DOMRect) => r.width > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;

function collectLED(list: Slot[]): Map<Slot, P[]> {
  return new Map(list.map((s) => {
    const b = s.board;
    if (!b.cur) return [s, []];
    const r = b.cv.getBoundingClientRect(); if (!inView(r)) return [s, []];
    const a = +getComputedStyle(b.cv).opacity || 1, p = b.pitch;
    return [s, b.dotsOf(b.cur).map((d) => ({ x: r.left + b.offX + d.x * p + p / 2, y: r.top + b.offY + d.y * p + p / 2, c: d.c, a, r: p * b.radius, g: b.glow }))
      .filter((d) => d.y > -4 && d.y < window.innerHeight + 4)];
  }));
}

/** Ink glyph samples per slot. Leaves are re-queried on every pass: a font swap relayouts the page
 *  and the twins are re-rendered (spec §6.2, a prototype pitfall). */
async function sampleInk(list: Slot[]): Promise<Map<Slot, P[]>> {
  const leavesNow = () => {
    const leaves: { el: Element; s: Slot; box: HTMLElement }[] = [];
    list.forEach((s) => {
      const { ink } = s;
      if (!ink.isConnected || !inView(ink.getBoundingClientRect())) return;
      const ls = [...ink.querySelectorAll("span")].filter((s) => !s.querySelector("span"));
      (ls.length ? ls : [ink]).forEach((el) => { if (el.textContent?.trim()) leaves.push({ el, s, box: ink }); });
    });
    return leaves;
  };
  await Promise.all(leavesNow().map(({ el }) => document.fonts.load(fontOf(getComputedStyle(el)), el.textContent ?? "").catch(() => undefined)));
  await document.fonts.ready; await raf();
  const W = window.innerWidth, Hh = window.innerHeight, st = 1.7;
  const oc = document.createElement("canvas"); oc.width = W; oc.height = Hh;
  const o = oc.getContext("2d", { willReadFrequently: true }), out = new Map<Slot, P[]>(list.map((s) => [s, []]));
  if (!o) return out;
  for (const { el, s, box } of leavesNow()) {
    const cs = getComputedStyle(el), r = el.getBoundingClientRect(), clip = box.getBoundingClientRect();
    o.clearRect(0, 0, W, Hh); o.font = fontOf(cs); (o as unknown as { letterSpacing: string }).letterSpacing = cs.letterSpacing;
    o.fillStyle = "#000"; o.textBaseline = "alphabetic";
    const m = o.measureText(el.textContent ?? "");
    o.fillText(el.textContent ?? "", r.left, r.top + m.fontBoundingBoxAscent);
    const x0 = Math.max(0, Math.floor(Math.max(r.left, clip.left))), x1 = Math.min(W, Math.ceil(Math.min(r.right, clip.right)));
    const y0 = Math.max(0, Math.floor(r.top)), y1 = Math.min(Hh, Math.ceil(r.bottom) + 2);
    if (x1 <= x0 || y1 <= y0) continue;
    const d = o.getImageData(x0, y0, x1 - x0, y1 - y0).data, ww = x1 - x0, c = hex(cs.color);
    for (let y = 0; y < y1 - y0; y += st) for (let x = 0; x < ww; x += st)
      if (d[((y | 0) * ww + (x | 0)) * 4 + 3] > 110) out.get(s)!.push({ x: x0 + x, y: y0 + y, c });
  }
  return out;
}

/** One frame of the flying dots at progress u (slot pairs from pairSlots). */
function dots(x: CanvasRenderingContext2D, pr: [P | null, P | null][], u: number, toO: boolean, fade: number, W: number) {
  for (const [L, I] of pr) {
    if (L && I) {
      const v = eio(cl((u - 0.1 - (L.x / W) * 0.22) / 0.6)), k = toO ? v : 1 - v, sw = Math.sin(Math.PI * v);
      const px = toO ? lerp(L.x, I.x, v) : lerp(I.x, L.x, v), py = (toO ? lerp(L.y, I.y, v) : lerp(I.y, L.y, v)) - sw * 6;
      const la = (L.a ?? 1) * (1 - k) * (toO ? fade : 1);
      if (la > 0.01) { const s = sprite(L.c, (L.r ?? 1.2) * lerp(1, 0.55, k), Math.round(((L.g ?? 1) * (1 - k) + sw * 0.8) * 4) / 4); if (s) { x.globalAlpha = la; x.drawImage(s.c, px - s.s / 2, py - s.s / 2, s.s, s.s); } }
      const ia = k * 0.92 * fade; if (ia > 0.01) { x.globalAlpha = ia; x.fillStyle = I.c; x.fillRect(px - 0.7, py - 0.7, 1.4, 1.4); }
    } else if (L) {          // a module hidden in 表: burns out going in, ignites late coming back
      const v = toO ? cl((u - 0.05) / 0.3) : cl((u - 0.55) / 0.25), a = (toO ? 1 - v : v) * (L.a ?? 1);
      if (a > 0.01) { const s = sprite(toO && v < 0.4 ? "#ffe2b0" : L.c, (L.r ?? 1.2) * (1 + (toO ? 0.5 * Math.sin(Math.PI * v) : 0)), toO ? 1 + v : 1); if (s) { x.globalAlpha = a; x.drawImage(s.c, L.x - s.s / 2, L.y - s.s / 2, s.s, s.s); } }
    } else if (I) { const a = (toO ? cl((u - 0.5) / 0.3) : 1 - cl(u / 0.3)) * fade * 0.92; if (a > 0.01) { x.globalAlpha = a; x.fillStyle = I.c; x.fillRect(I.x - 0.7, I.y - 0.7, 1.4, 1.4); } }
  }
  x.globalAlpha = 1;
}

/** W3 墨聚合·全量: the real page opens as a circle VT from the switch (640ms) — charts, badges, the scene plate and
 *  plain DOM included — while the text flies as dots on #wov (1300ms; dots only, no paper / dark disc). The text
 *  leaves the old snapshot (`inking` before the capture) and the dots fly from where it was; #wov is its own VT group
 *  (`wov`, live in the new image) above the clipped root. Without View Transitions the world switches directly.
 *  Degrade level ≥ 1 (motion/perf): every other dot. */
async function ink(to: World, org: { x: number; y: number }) {
  const start = startOf();
  if (typeof start !== "function") { apply(to); return; }
  const list = slots(), toO = to === "omote", D = dpr(), W = window.innerWidth, Hh = window.innerHeight;
  const ov = document.createElement("canvas"); ov.id = "wov";
  ov.width = W * D; ov.height = Hh * D;
  const x = ov.getContext("2d");
  if (!x) { apply(to); return; }
  x.scale(D, D);
  // degrade: every other dot per slot, on both sides before pairing, so the stand-in and the flight are the same dots
  const half = degrade() >= 1;
  const thin = (m: Map<Slot, P[]>) => (half ? new Map([...m].map(([s, a]) => [s, a.filter((_, i) => !(i & 1))])) : m);
  let tr: VT | undefined;
  try {
    const src = thin(toO ? collectLED(list) : await sampleInk(list));
    // u = 0, one-sided: the text as dots, standing in for it until the first frame
    dots(x, [...src.values()].flat().map((p): [P | null, P | null] => (toO ? [p, null] : [null, p])), 0, toO, 1, W);
    ov.style.setProperty("view-transition-name", "wov");
    document.body.appendChild(ov); H().classList.add("inking", "vt-wink");
    tr = start.call(document, update(to));
    try { await tr.ready; } catch { return; }
    const t0 = performance.now(), at = `at ${org.x}px ${org.y}px`;
    H().animate({ clipPath: [`circle(0px ${at})`, `circle(${diagOf()}px ${at})`] },
      { duration: d(W3_REVEAL_MS), easing: EASE.inOut, fill: "both", pseudoElement: "::view-transition-new(root)" });
    let dst: Map<Slot, P[]>;
    if (toO) { await raf(); dst = thin(await sampleInk(slots())); } else { await raf(); await raf(); dst = thin(collectLED(slots())); }
    // by slot: a module hidden in 表 has a board on one side only (spec §6.2)
    const pr = toO ? pairSlots(src, dst) : pairSlots(dst, src), dur = d(W3_MS);
    let revealed = false;
    await new Promise<void>((done, fail) => {
      const tick = (now: number) => {
        const u = Math.min(1, (now - t0) / dur);
        try {
          if (u >= 0.8 && !revealed) { revealed = true; H().classList.remove("inking"); }
          x.clearRect(0, 0, W, Hh);
          dots(x, pr, u, toO, 1 - cl((u - 0.8) / 0.2), W);
        } catch (e) { fail(e); return; }
        if (u < 1) requestAnimationFrame(tick); else done();
      };
      requestAnimationFrame(tick);
    });
    try { await tr.finished; } catch { /* the switch happened either way */ }
  } finally {
    await tr?.updateCallbackDone?.catch(() => undefined);
    ov.remove(); H().classList.remove("inking", "vt-wink");
  }
}

export async function toggleWorld(origin?: Element | null): Promise<void> {
  if (busy) return;
  busy = true;
  const to: World = getWorld() === "ura" ? "omote" : "ura";
  try {
    if (reduced()) apply(to);
    else if (worldFxSource() === "ink") {
      const r = origin?.getBoundingClientRect() ?? { left: window.innerWidth - 60, top: window.innerHeight - 40, width: 0, height: 0 };
      await ink(to, { x: r.left + r.width / 2, y: r.top + r.height / 2 });
    } else await vt(to);
  } catch (e) {
    console.error("[world] switch failed", e);     // e.g. no pseudoElement support in animate()
  } finally {
    busy = false;
  }
  // Persist whatever actually happened: a transition that failed after the flip still flipped.
  if (getWorld() === to) persist(to);
}
