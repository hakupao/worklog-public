import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetLangFadeForTests, langFadeAt, langFadeBegin } from "../../src/motion/langFade";
import { langHoldBegin, langRelease } from "../../src/motion/langHold";
import { rippleMs, setOrigin } from "../../src/motion/ripple";
import { setFetchingSource } from "../../src/motion/settle";
import { DUR, osReduced, setReducedSource, SETTLE } from "../../src/motion/tokens";

// DL (motion r2a 设计 §7.1): [data-lang-fade] containers, canvases and chart boxes fade with the language ripple —
// the old picture as a ghost in place, the live element held at opacity 0, at the ripple time the ghost out over
// `tap` and the element in over `quick`.
type Call = { el: Element; kf: Keyframe[]; o: KeyframeAnimationOptions; cancelled: boolean };
let calls: Call[] = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  calls = [];
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 300, height: 100, left: 200, top: 300, right: 500, bottom: 400, x: 200, y: 300, toJSON() {} } as DOMRect);
  (Element.prototype as unknown as { animate: unknown }).animate = function (this: Element, kf: Keyframe[], o: KeyframeAnimationOptions) {
    const c: Call = { el: this, kf, o: o ?? {}, cancelled: false };
    calls.push(c);
    return { finished: new Promise<void>(() => {}), cancel() { c.cancelled = true; } };
  };
  setOrigin({ x: 0, y: 0 });
});
afterEach(() => {
  __resetLangFadeForTests();
  langRelease();
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  setReducedSource(osReduced);
  setFetchingSource(() => 0);
  setOrigin(null);
  try { localStorage.removeItem("wl-degrade"); } catch { /* none */ }
  document.body.innerHTML = "";
});

const box = (text: string, attr = true) => {
  const host = document.createElement("div");
  const el = document.createElement("div");
  if (attr) el.setAttribute("data-lang-fade", "");
  el.textContent = text;
  host.appendChild(el);
  document.body.appendChild(host);
  return el;
};
const ghosts = () => [...document.querySelectorAll<HTMLElement>("[data-ghost]")];
const on = (el: Element) => calls.filter((c) => c.el === el);
const held = (el: Element) => on(el).filter((c) => c.kf.length === 2 && c.kf.every((k) => k.opacity === 0) && !c.cancelled);
const flush = () => Promise.resolve();   // MutationObserver records are delivered in a microtask

describe("langFadeBegin: [data-lang-fade] containers", () => {
  it("text changed: ghost in place, element held at 0; at its ripple time the ghost fades out over tap, the element in over quick", async () => {
    const el = box("中文");
    langFadeBegin();
    expect(ghosts()).toHaveLength(1);
    expect(ghosts()[0].textContent).toBe("中文");
    expect(held(el)).toHaveLength(1);
    el.textContent = "日本語";
    await flush();
    const due = rippleMs(el, 1);
    expect(due).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(due - 1);
    expect(held(el)).toHaveLength(1);
    expect(on(ghosts()[0])).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(held(el)).toHaveLength(0);                                    // the hold is cancelled
    const g = calls.find((c) => c.el.hasAttribute("data-ghost"))!;
    expect(g.kf).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    expect(g.o.duration).toBe(DUR.tap);
    const back = on(el).at(-1)!;
    expect(back.kf).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(back.o.duration).toBe(DUR.quick);
    expect(back.o.delay).toBe(DUR.tap);
  });

  it("text not changed within SETTLE.min: the ghost goes, the element is let go, no fade runs", async () => {
    const el = box("Settings");
    langFadeBegin();
    expect(ghosts()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(SETTLE.min);
    expect(ghosts()).toHaveLength(0);
    expect(held(el)).toHaveLength(0);
    expect(calls.filter((c) => c.kf.some((k) => k.opacity === 1))).toHaveLength(0);
  });

  it("nested containers: only the outermost fades", () => {
    const outer = box("外");
    const inner = document.createElement("span");
    inner.setAttribute("data-lang-fade", "");
    inner.textContent = "内";
    outer.appendChild(inner);
    langFadeBegin();
    expect(ghosts()).toHaveLength(1);
    expect(held(outer)).toHaveLength(1);
    expect(on(inner)).toHaveLength(0);
  });

  it("a second switch mid-fade: one ghost (the oldest picture), the new round's due time", async () => {
    const el = box("中文");
    langFadeBegin();
    el.textContent = "日本語";
    await flush();
    await vi.advanceTimersByTimeAsync(10);
    langFadeBegin();                                                     // tapped again before the first fade ran
    expect(ghosts()).toHaveLength(1);
    expect(ghosts()[0].textContent).toBe("中文");
    el.textContent = "English";
    await flush();
    await vi.advanceTimersByTimeAsync(rippleMs(el, 1) - 1);
    expect(held(el)).toHaveLength(1);                                    // timed from the second switch
    await vi.advanceTimersByTimeAsync(1);
    expect(held(el)).toHaveLength(0);
    expect(calls.filter((c) => c.el.hasAttribute("data-ghost"))).toHaveLength(1);
  });

  it("a page change mid-fade: a container gone before its text changed loses its ghost by SETTLE.min; one gone after, at its ripple time, with no fade-in", async () => {
    const early = box("中文");
    const late = box("设置");
    langFadeBegin();
    expect(ghosts()).toHaveLength(2);
    late.textContent = "設定";
    await flush();
    early.parentElement!.removeChild(early);                             // the page goes before early's text changed
    late.remove();                                                       // and after late's did
    await vi.advanceTimersByTimeAsync(rippleMs(late, 1));
    expect(ghosts().filter((g) => g.textContent === "设置")).toHaveLength(0);
    expect(on(late).filter((c) => c.kf[0]?.opacity === 0 && c.kf[1]?.opacity === 1)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(SETTLE.min);
    expect(ghosts()).toHaveLength(0);
    expect(calls.filter((c) => c.kf.some((k) => k.opacity === 1))).toHaveLength(0);
  });

  it("a second tap before the first round's idle check: the first round's idle timer does not drop the second round's fade", async () => {
    const el = box("中文");
    langFadeBegin();
    await vi.advanceTimersByTimeAsync(100);
    langFadeBegin();                                                     // text not changed yet: one fade, reused
    await vi.advanceTimersByTimeAsync(SETTLE.min - 100 + 50);           // past round 1's idle (900), before round 2's (1000)
    expect(ghosts()).toHaveLength(1);
    expect(held(el)).toHaveLength(1);
    el.textContent = "日本語";
    await flush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls.filter((c) => c.el.hasAttribute("data-ghost") && c.o.duration === DUR.tap)).toHaveLength(1);
    expect(held(el)).toHaveLength(0);
  });

  it("reduced(): nothing is ghosted or held", () => {
    setReducedSource(() => true);
    const el = box("中文");
    langFadeBegin();
    expect(ghosts()).toHaveLength(0);
    expect(calls).toHaveLength(0);
    expect(langFadeAt(el)).toBeNull();
  });
});

describe("langFadeAt: a canvas / chart redraw", () => {
  it("one UI wave and one data wave per round per element", () => {
    const el = box("x", false);
    expect(langFadeAt(el)).toBeNull();                                   // no round yet
    langFadeBegin();
    const ui = langFadeAt(el, false);
    expect(ui).not.toBeNull();
    expect(langFadeAt(el, false)).toBeNull();                            // the UI wave: once
    const data = langFadeAt(el, true);
    expect(data).not.toBeNull();
    expect(langFadeAt(el, true)).toBeNull();                             // the data wave: once
    expect(langFadeAt(el)).toBeNull();                                   // undefined: UI done, data done
    expect(ghosts()).toHaveLength(1);                                    // the waves share the one ghost
    langFadeBegin();                                                     // a new round: both again
    expect(langFadeAt(el, false)).not.toBeNull();
    expect(langFadeAt(el, true)).not.toBeNull();
  });

  it("the data wave inside the L3 hold waits for the hold, then fades at k = 0.5", async () => {
    setFetchingSource(() => 0);
    const el = box("x", false);
    langHoldBegin();
    langFadeBegin();
    const done = langFadeAt(el, true)!;
    done();
    await vi.advanceTimersByTimeAsync(SETTLE.cap - 1);                   // the hold is not armed: still parked
    expect(held(el)).toHaveLength(1);
    langRelease();
    await vi.advanceTimersByTimeAsync(rippleMs(el, 0.5));
    expect(held(el)).toHaveLength(0);
    expect(calls.filter((c) => c.el.hasAttribute("data-ghost") && c.o.duration === DUR.tap)).toHaveLength(1);
  });

  it("degrade() ≥ 2 or reduced(): null, nothing ghosted", () => {
    const el = box("x", false);
    langFadeBegin();
    localStorage.setItem("wl-degrade", "2");
    expect(langFadeAt(el)).toBeNull();
    localStorage.removeItem("wl-degrade");
    setReducedSource(() => true);
    expect(langFadeAt(el)).toBeNull();
    expect(ghosts()).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it("a second round shortly before the first round's cap: the cap is re-armed from the second round", async () => {
    const el = box("x", false);
    langFadeBegin();
    expect(langFadeAt(el, false)).not.toBeNull();                       // round 1's redraw never lands
    await vi.advanceTimersByTimeAsync(SETTLE.cap * 2 - 100);
    langFadeBegin();
    const done = langFadeAt(el, false)!;                                 // round 2 takes the same fade
    expect(done).not.toBeNull();
    await vi.advanceTimersByTimeAsync(200);                              // past round 1's cap
    expect(held(el)).toHaveLength(1);
    expect(calls.filter((c) => c.el.hasAttribute("data-ghost"))).toHaveLength(0);
    done();
    await vi.advanceTimersByTimeAsync(rippleMs(el, 1));
    expect(held(el)).toHaveLength(0);
    expect(calls.filter((c) => c.el.hasAttribute("data-ghost") && c.o.duration === DUR.tap)).toHaveLength(1);
  });

  it("a callback never called (the component went away mid-wait): released after d(SETTLE.cap) × 2, ghost gone", async () => {
    const el = box("x", false);
    langFadeBegin();
    const done = langFadeAt(el, false);
    expect(done).not.toBeNull();
    expect(held(el)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(SETTLE.cap * 2 - 1);
    expect(held(el)).toHaveLength(1);
    el.remove();                                                         // unmounted: no fade-in, the ghost just goes
    expect(ghosts()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(held(el)).toHaveLength(0);
    expect(ghosts()).toHaveLength(0);
  });
});
