// web/test/m/anim-page.test.tsx — MR2 (设计 §4.1): a tab change crossfades the page; nothing else does.
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../src/api/queries";
import MobileApp from "../../src/m/MobileApp";
import { __resetMobileOptOutForTests } from "../../src/m/route";
import { DUR, EASE } from "../../src/motion/tokens";
import { DEFAULT_PREFS } from "../../src/prefs/defaults";
import { PREFS_KEY } from "../../src/prefs/usePrefs";
import type { Prefs } from "../../src/prefs/types";
import { installAnim, uninstallAnim } from "./anim-env";

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
let prefs: Prefs = DEFAULT_PREFS;
const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() { return this; } }) as DOMRect;

beforeEach(() => {
  installAnim();
  prefs = DEFAULT_PREFS;
  window.location.hash = "#/m/now";
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    const url = String(u);
    if (url.startsWith("/api/prefs")) return json(prefs);
    if (url.startsWith("/api/weeks/")) return json({ week: "x", days: [], total_minutes: 0, unassigned: 0, hidden: 0 });
    if (url.startsWith("/api/day-plans/")) return json({ error: "no plan" }, 404);
    return json([]);
  }));
  // jsdom lays nothing out: the page has a box (a ghost needs one), each tab link is 80 wide from x 0, the bar at x 0
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.matches("main.m-main")) return rect(0, 44, 390, 600);
    const a = this.closest(".m-tabs-in > a");
    if (a) return rect([...a.parentElement!.children].indexOf(a) * 80, 790, 80, 54);
    if (this.matches("nav.m-tabs")) return rect(0, 790, 400, 54);
    return rect(0, 0, 0, 0);
  });
});
afterEach(() => { uninstallAnim(); localStorage.clear(); __resetMobileOptOutForTests(); window.location.hash = ""; });

const animate = () => vi.spyOn(Element.prototype, "animate");
const on = (spy: ReturnType<typeof animate>, sel: string) =>
  spy.mock.calls.map((c, i) => ({ el: spy.mock.contexts[i] as Element, frames: c[0] as Keyframe[], opts: c[1] as KeyframeAnimationOptions, a: spy.mock.results[i].value as Animation }))
    .filter((x) => x.el.matches(sel));
const go = (h: string) => act(() => { window.location.hash = h; window.dispatchEvent(new HashChangeEvent("hashchange")); });
function app(qc: QueryClient = createQueryClient()) {
  return { qc, ...render(<QueryClientProvider client={qc}><MobileApp /></QueryClientProvider>) };
}
const settled = () => waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/prefs/), expect.anything()));

describe("MR2 page crossfade", () => {
  it("a tab change leaves one ghost of the old page fading out over quick, removed when it ends", async () => {
    app();
    await settled();
    const spy = animate();
    go("#/m/tl");
    const ghosts = document.querySelectorAll("[data-ghost]");
    expect(ghosts).toHaveLength(1);
    const out = on(spy, "[data-ghost]");
    expect(out).toHaveLength(1);
    expect(out[0].frames.map((f) => f.opacity)).toEqual([1, 0]);
    expect(out[0].opts).toMatchObject({ duration: DUR.quick, easing: EASE.out, fill: "forwards" });
    await act(async () => { out[0].a.finish(); await out[0].a.finished; });
    expect(document.querySelector("[data-ghost]")).toBeNull();
  });
  it("a second tab change mid-fade: the copy starts from the page's current opacity, and every copy goes", async () => {
    app();
    await settled();
    const spy = animate();
    go("#/m/tl");                                            // A → B: B is fading in
    const b = document.querySelector<HTMLElement>("main.m-main:not([data-ghost])")!;
    b.style.opacity = "0.4";                                 // where B's fade-in is (jsdom runs no animation)
    go("#/m/plan");                                          // B → C within the fade
    const outs = on(spy, "[data-ghost]");
    expect(outs).toHaveLength(2);
    expect(outs[1].frames[0].opacity).toBe(0.4);
    expect(outs[1].frames[1].opacity).toBe(0);
    await act(async () => { for (const o of outs) { o.a.finish(); await o.a.finished; } });
    expect(document.querySelector("[data-ghost]")).toBeNull();
  });
  it("the copy is fixed at the page's viewport box (a scrolled page does not keep the document tall)", async () => {
    app();
    await settled();
    vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
      if (this.matches("main.m-main")) return rect(0, -1000, 390, 2400);   // scrolled 1044px down a long page
      return rect(0, 0, 0, 0);
    });
    go("#/m/tl");
    const g = document.querySelector<HTMLElement>("[data-ghost]")!;
    expect(g.style.position).toBe("fixed");
    expect([g.style.top, g.style.left, g.style.width, g.style.height]).toEqual(["-1000px", "0px", "390px", "2400px"]);
  });
  it("the copy drops live-region roles (a page's status line is not announced twice)", async () => {
    app();
    await settled();
    const main = document.querySelector("main.m-main")!;
    main.insertAdjacentHTML("beforeend", '<p role="status" aria-live="polite">s</p><p role="alert">a</p><p role="note">n</p>');
    go("#/m/tl");
    const g = document.querySelector<HTMLElement>("[data-ghost]")!;
    expect(g.querySelector("[aria-live], [role=status], [role=alert]")).toBeNull();
    expect(g.querySelector("[role=note]")).not.toBeNull();
  });
  it("the new page fades in once, 0 → 1", async () => {
    app();
    await settled();
    const spy = animate();
    go("#/m/tl");
    const main = document.querySelector("main.m-main:not([data-ghost])")!;
    const ins = on(spy, "main.m-main:not([data-ghost])");
    expect(ins).toHaveLength(1);
    expect(ins[0].el).toBe(main);
    expect(ins[0].frames.map((f) => f.opacity)).toEqual([0, 1]);
    expect(ins[0].opts).toMatchObject({ duration: DUR.quick, easing: EASE.out, fill: "backwards" });
  });
  it("the same tab with a parameter (timeline 换日) does not fade", async () => {
    window.location.hash = "#/m/tl";
    app();
    await settled();
    const spy = animate();
    go("#/m/tl/2026-10-02");
    expect(document.querySelector("[data-ghost]")).toBeNull();
    expect(on(spy, "main.m-main")).toHaveLength(0);
  });
  it("the first render does not fade", async () => {
    const spy = animate();
    app();
    await settled();
    expect(document.querySelector("[data-ghost]")).toBeNull();
    expect(on(spy, "main.m-main")).toHaveLength(0);
  });
  it("动效 off: a tab change neither ghosts nor fades", async () => {
    prefs = { ...DEFAULT_PREFS, anim: "off" };
    app();
    await waitFor(() => expect(document.documentElement.classList.contains("rm")).toBe(true));
    const spy = animate();
    go("#/m/tl");
    expect(document.querySelector("[data-ghost]")).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });
  it("remounted on another tab after an unmount: no ghost, no fade", async () => {
    const first = app();
    await settled();
    go("#/m/tl");
    first.unmount();
    document.querySelectorAll("[data-ghost]").forEach((g) => g.remove());
    window.location.hash = "#/m/plan";
    const spy = animate();
    app();
    await settled();
    expect(document.querySelector("[data-ghost]")).toBeNull();
    expect(on(spy, "main.m-main")).toHaveLength(0);
  });
  it("an unrelated re-render on the same tab leaves no ghost (the ref callback is stable)", async () => {
    const { qc } = app();
    await settled();
    const spy = animate();
    act(() => { qc.setQueryData<Prefs>(PREFS_KEY, (p) => ({ ...(p ?? DEFAULT_PREFS), dock: "pin" })); });
    expect(document.querySelector("[data-ghost]")).toBeNull();
    expect(on(spy, "main.m-main")).toHaveLength(0);
  });
});

describe("MR2 tab indicator (设计 §4.2)", () => {
  const ind = () => document.querySelector<HTMLElement>("nav.m-tabs > .m-tab-ind")!;
  it("first render: under the current tab, 20% in and 60% wide; not animated", async () => {
    const spy = animate();
    app();
    await settled();
    expect(ind()).not.toBeNull();
    expect(ind().getAttribute("aria-hidden")).toBe("true");
    expect([ind().style.left, ind().style.width]).toEqual(["16px", "48px"]);
    expect(on(spy, ".m-tab-ind")).toHaveLength(0);
  });
  it("to the third tab: moved there, sliding once from the old tab over base", async () => {
    app();
    await settled();
    const spy = animate();
    go("#/m/tasks");
    expect([ind().style.left, ind().style.width]).toEqual(["176px", "48px"]);
    const slid = on(spy, ".m-tab-ind");
    expect(slid).toHaveLength(1);
    expect(String(slid[0].frames[0].transform)).toContain("translateX(-160px)");
    expect(slid[0].frames[1].transform).toBe("none");
    expect(slid[0].opts).toMatchObject({ duration: DUR.base, easing: EASE.out });
  });
  it("a resize re-places it by the new boxes without animating", async () => {
    window.location.hash = "#/m/tasks";
    app();
    await settled();
    const spy = animate();
    vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
      const a = this.closest(".m-tabs-in > a");
      if (a) return rect([...a.parentElement!.children].indexOf(a) * 100, 790, 100, 54);
      return rect(0, 790, 500, 54);
    });
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect([ind().style.left, ind().style.width]).toEqual(["220px", "60px"]);
    expect(spy).not.toHaveBeenCalled();
  });
  it("the bar's box settling later (its styles land after the first measure) re-places it without animating", async () => {
    const seen: ResizeObserverCallback[] = [];
    vi.stubGlobal("ResizeObserver", class { constructor(cb: ResizeObserverCallback) { seen.push(cb); } observe() {} unobserve() {} disconnect() {} });
    window.location.hash = "#/m/plan";
    app();
    await settled();
    expect(ind().style.left).toBe("256px");                 // tab 3 at 240, 80 wide
    const spy = animate();
    vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
      const a = this.closest(".m-tabs-in > a");
      if (a) return rect(4 + [...a.parentElement!.children].indexOf(a) * 76, 790, 76, 54);
      return rect(0, 790, 390, 54);
    });
    act(() => { for (const cb of seen) cb([], {} as ResizeObserver); });
    expect([ind().style.left, ind().style.width]).toEqual([`${4 + 3 * 76 + 0.2 * 76}px`, `${0.6 * 76}px`]);
    expect(spy).not.toHaveBeenCalled();
  });
  it("between tabs of different widths the slide also scales: scaleX(old width / new width)", async () => {
    const W = [80, 80, 120, 80, 80], L = W.map((_, i) => W.slice(0, i).reduce((a, b) => a + b, 0));
    vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
      const a = this.closest(".m-tabs-in > a");
      if (a) { const i = [...a.parentElement!.children].indexOf(a); return rect(L[i], 790, W[i], 54); }
      if (this.matches("main.m-main")) return rect(0, 44, 390, 600);
      return rect(0, 790, 440, 54);
    });
    app();
    await settled();
    const spy = animate();
    go("#/m/tasks");                                          // from 16 / 48 to 160 + 24 = 184 / 72
    expect([ind().style.left, ind().style.width]).toEqual(["184px", "72px"]);
    expect(on(spy, ".m-tab-ind")[0].frames[0].transform).toBe(`translateX(-168px) scaleX(${48 / 72})`);
  });
  it("动效 off: placed, never animated", async () => {
    prefs = { ...DEFAULT_PREFS, anim: "off" };
    app();
    await waitFor(() => expect(document.documentElement.classList.contains("rm")).toBe(true));
    const spy = animate();
    go("#/m/tasks");
    expect(ind().style.left).toBe("176px");
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("anim-env", () => {
  it("uninstallAnim leaves no animate on the prototype even while a test still spies on it", () => {
    vi.spyOn(Element.prototype, "animate");
    uninstallAnim();
    expect("animate" in Element.prototype).toBe(false);
    installAnim();                                          // the file's afterEach uninstalls again
  });
});
