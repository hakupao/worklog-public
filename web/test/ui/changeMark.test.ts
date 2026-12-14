// motion r2b 设计 §4.4: 表's underline under a changed ink twin, fading out over d(DUR.glow) on GLOW_EASE.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GLOW_EASE } from "../../src/led/glow";
import { DUR, osReduced, setReducedSource, setSpeedSource } from "../../src/motion/tokens";
import { markChange } from "../../src/ui/changeMark";

type Fake = { kf: Keyframe[]; o: KeyframeAnimationOptions; finish: () => void; cancel: () => void };
let anims: Fake[] = [];
beforeEach(() => {
  anims = [];
  (Element.prototype as unknown as { animate: unknown }).animate = function (kf: Keyframe[], o: KeyframeAnimationOptions) {
    let ok!: () => void, no!: (e: unknown) => void;
    const finished = new Promise<void>((r, j) => { ok = r; no = j; });
    const a: Fake = { kf, o, finish: () => ok(), cancel: () => no(new DOMException("cancelled", "AbortError")) };
    anims.push(a);
    return { finished, cancel: a.cancel, playState: "running" };
  };
});
afterEach(() => {
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  setReducedSource(osReduced); setSpeedSource(() => 1);
  localStorage.removeItem("wl-degrade");
});
const ink = () => { const el = document.createElement("span"); el.className = "ink"; el.style.color = "rgb(15, 28, 46)"; document.body.appendChild(el); return el; };
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("markChange (设计 §4.4)", () => {
  it("adds chg and an underline animation", () => {
    const el = ink();
    setSpeedSource(() => 0.5);
    markChange(el);
    expect(el.classList.contains("chg")).toBe(true);
    expect(anims).toHaveLength(1);
    expect(anims[0].kf).toEqual([{ textDecorationColor: "rgb(15, 28, 46)" }, { textDecorationColor: "transparent" }]);
    expect(anims[0].o).toMatchObject({ duration: DUR.glow * 2, easing: GLOW_EASE });
  });
  it("removes chg when it ends", async () => {
    const el = ink();
    markChange(el);
    anims[0].finish();
    await settle();
    expect(el.classList.contains("chg")).toBe(false);
    markChange(el);
    anims[1].cancel();                                // cancelled (a world switch, a removed element) ends it too
    await settle();
    expect(el.classList.contains("chg")).toBe(false);
  });
  it("a second underline keeps chg until both end; another animation on the ink (its swap slide) does not", async () => {
    const el = ink();
    el.getAnimations = () => [{ playState: "running" } as Animation];   // the ink's swap slide, still running
    markChange(el);
    markChange(el);
    anims[0].finish();
    await settle();
    expect(el.classList.contains("chg")).toBe(true);
    anims[1].finish();
    await settle();
    expect(el.classList.contains("chg")).toBe(false);
  });
  it("reduced(): nothing", () => {
    setReducedSource(() => true);
    const el = ink();
    markChange(el);
    expect(el.classList.contains("chg")).toBe(false);
    expect(anims).toHaveLength(0);
  });
  it("degrade 2: the underline still (设计 §3.3; O1 review LOW-2)", () => {
    localStorage.setItem("wl-degrade", "2");
    const el = ink();
    markChange(el);
    expect(el.classList.contains("chg")).toBe(true);
    expect(anims).toHaveLength(1);
  });
  it("degrade 3: nothing", () => {
    localStorage.setItem("wl-degrade", "3");
    const el = ink();
    markChange(el);
    expect(el.classList.contains("chg")).toBe(false);
    expect(anims).toHaveLength(0);
  });
  it("no Element.animate (jsdom, an old engine): nothing", () => {
    delete (Element.prototype as unknown as { animate?: unknown }).animate;
    const el = ink();
    markChange(el);
    expect(el.classList.contains("chg")).toBe(false);
  });
});
