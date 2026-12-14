// web/test/m/anim-lang.test.ts — ML2 (设计 §5): the phone's language switch fades its text containers in a ripple
// from the language key; a throw anywhere leaves no container transparent (§5.3).
import { defaultScheduler, notifyManager, QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createElement, useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../src/api/queries";
import { fadeSwap, langHoldFlush, langHoldOpen, langHoldRelease, langSwitch } from "../../src/m/anim/lang";
import MobileApp from "../../src/m/MobileApp";
import { __resetMobileOptOutForTests } from "../../src/m/route";
import { TopBar } from "../../src/m/ui/TopBar";
import { setOrigin, rippleMs } from "../../src/motion/ripple";
import { setFetchingSource, settle } from "../../src/motion/settle";
import { DUR, EASE, LIMIT, SETTLE, osReduced, setReducedSource } from "../../src/motion/tokens";
import { DEFAULT_PREFS } from "../../src/prefs/defaults";
import type { Prefs } from "../../src/prefs/types";
import { V2Context } from "../../src/ui/context";
import { installAnim, uninstallAnim } from "./anim-env";

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() { return this; } }) as DOMRect;

/** Three containers the real selector picks: the top bar title and two page rows. */
function board(): HTMLElement[] {
  document.body.innerHTML = `<div class="m-app"><header class="m-top"><h1>此刻</h1></header>
    <main class="m-main"><div class="m-stack"><p>行一</p><p>行二</p></div></main></div>`;
  return [document.querySelector<HTMLElement>(".m-top>h1")!, ...document.querySelectorAll<HTMLElement>(".m-stack>p")];
}
/** Every element has a box (a ghost needs one), stacked 40px apart, ghosts included. */
const boxes = () => vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
  const all = [...document.querySelectorAll("h1:not([data-ghost]), p:not([data-ghost])")];
  return rect(10, 20 + Math.max(0, all.indexOf(this)) * 40, 200, 30);
});
const animate = () => vi.spyOn(Element.prototype, "animate");
const on = (spy: ReturnType<typeof animate>, el: Element) =>
  spy.mock.calls.map((c, i) => ({ el: spy.mock.contexts[i] as Element, frames: c[0] as Keyframe[], opts: c[1] as KeyframeAnimationOptions }))
    .filter((x) => x.el === el);
const ghosts = () => document.querySelectorAll<HTMLElement>("[data-ghost]");
const flush = () => new Promise((r) => setTimeout(r, 0));
/** Late throws are kept, not run: the callbacks a no-delay setTimeout got. */
function catchLate() {
  const real = window.setTimeout;
  const later: (() => void)[] = [];
  vi.spyOn(window, "setTimeout").mockImplementation(((f: () => void, ms?: number) => {
    if (ms === undefined) { later.push(f); return 0; }
    return real(f, ms);
  }) as typeof window.setTimeout);
  return { throwsOf: (msg: string) => later.filter((f) => { try { f(); } catch (e) { return (e as Error).message === msg; } return false; }) };
}

beforeEach(installAnim);
afterEach(() => { uninstallAnim(); setReducedSource(osReduced); setOrigin(null); vi.useRealTimers(); });
/** The hand-built boards (not React's): gone after each of their tests. */
const clearBoard = () => { document.querySelector(".m-app")?.remove(); };

describe("ML2 fadeSwap: the UI wave", () => {
  afterEach(clearBoard);
  it("a changed container gets a ghost fading out and itself fading in, both after its ripple delay; an unchanged one drops its ghost at once", async () => {
    const [h1, a, b] = board();
    boxes();
    setOrigin({ x: 0, y: 0 });
    const spy = animate();
    const delays = [h1, a].map((el) => rippleMs(el, 1));
    fadeSwap(1, () => { h1.textContent = "現在"; a.textContent = "Row 1"; });
    expect(ghosts()).toHaveLength(3);
    expect([h1, a, b].map((el) => el.style.opacity)).toEqual(["0", "0", "0"]);
    await flush();
    expect([h1, a, b].map((el) => el.style.opacity)).toEqual(["", "", ""]);
    expect(ghosts()).toHaveLength(2);                          // b's text did not change: its copy is gone, no blink
    expect(on(spy, b)).toHaveLength(0);
    [h1, a].forEach((el, i) => {
      const g = el.nextElementSibling!;                        // a copy goes in right after its container
      expect(g.hasAttribute("data-ghost")).toBe(true);
      const out = on(spy, g)[0], inn = on(spy, el)[0];
      expect(out.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
      expect(out.opts).toMatchObject({ duration: DUR.tap, delay: delays[i], easing: EASE.out });
      expect(inn.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
      expect(inn.opts).toMatchObject({ duration: DUR.quick, delay: delays[i] + DUR.tap, easing: EASE.out });
    });
    expect(delays[1]).toBeGreaterThan(delays[0]);              // farther from the key: later
  });

  it("no DOM change within LIMIT.commit: every ghost goes, every opacity comes back", () => {
    vi.useFakeTimers();
    const els = board();
    boxes();
    const spy = animate();
    fadeSwap(1, () => {});
    expect(ghosts()).toHaveLength(3);
    vi.advanceTimersByTime(LIMIT.commit - 1);
    expect(ghosts()).toHaveLength(3);
    vi.advanceTimersByTime(1);
    expect(ghosts()).toHaveLength(0);
    expect(els.map((el) => el.style.opacity)).toEqual(["", "", ""]);
    expect(spy).not.toHaveBeenCalled();
  });

  it("R3 LOW: a throw while hiding (the second container's box) restores the first, leaves no ghost, still changes once, rethrows later", () => {
    const [h1, a] = board();
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this === a) throw new Error("box broke");
      return rect(10, 20, 200, 30);
    });
    const late = catchLate();
    h1.style.opacity = "0.5";
    const change = vi.fn();
    expect(() => fadeSwap(1, change)).not.toThrow();
    expect(h1.style.opacity).toBe("0.5");
    expect(ghosts()).toHaveLength(0);
    expect(change).toHaveBeenCalledTimes(1);
    expect(late.throwsOf("box broke")).toHaveLength(1);
  });

  it("a throw after the copies are down (the second container's animations) restores the hidden first, removes every copy, still changes once", () => {
    const [h1, a] = board();
    boxes();
    const own = Element.prototype.getAnimations;
    vi.spyOn(Element.prototype, "getAnimations").mockImplementation(function (this: Element, ...args) {
      if (this === a) throw new Error("hide broke");
      return own.apply(this, args);
    });
    const late = catchLate();
    h1.style.opacity = "0.5";
    const change = vi.fn();
    expect(() => fadeSwap(1, change)).not.toThrow();
    expect(h1.style.opacity).toBe("0.5");
    expect(a.style.opacity).toBe("");
    expect(ghosts()).toHaveLength(0);
    expect(change).toHaveBeenCalledTimes(1);
    expect(late.throwsOf("hide broke")).toHaveLength(1);
  });

  it("a throw while judging (the second container's animate) restores every opacity, drops that ghost, fades the others, rethrows later", async () => {
    const [h1, a, b] = board();
    boxes();
    const real = Element.prototype.animate;
    const spy = vi.spyOn(Element.prototype, "animate").mockImplementation(function (this: Element, ...args: Parameters<Element["animate"]>) {
      if (this === a) throw new Error("animate broke");
      return real.apply(this, args);
    });
    const late = catchLate();
    fadeSwap(1, () => { h1.textContent = "x"; a.textContent = "y"; b.textContent = "z"; });
    await flush();
    expect([h1, a, b].map((el) => el.style.opacity)).toEqual(["", "", ""]);
    const gs = [...ghosts()];
    expect(gs.map((g) => g.textContent)).toEqual(["此刻", "行二"]);   // a's copy (行一) is gone
    expect(on(spy, h1)).toHaveLength(1);
    expect(on(spy, b)).toHaveLength(1);
    gs.forEach((g) => expect(on(spy, g)).toHaveLength(1));
    expect(late.throwsOf("animate broke")).toHaveLength(1);
  });

  it("reads every container before the first ghost goes in (no layout per container)", () => {
    const els = board();
    const seen: number[] = [];
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (els.includes(this as HTMLElement)) seen.push(ghosts().length);
      return rect(10, 20, 200, 30);
    });
    fadeSwap(1, () => {});
    expect(seen.length).toBeGreaterThanOrEqual(3);
    expect(seen.every((n) => n === 0)).toBe(true);
  });

  it("a container's own running opacity animation is finished before it hides: no two layers of text", () => {
    const [h1] = board();
    boxes();
    const own = h1.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DUR.quick, fill: "backwards" });
    expect(h1.getAnimations()).toHaveLength(1);
    fadeSwap(1, () => {});                                     // the copies are down and the containers hidden now
    expect(ghosts()).toHaveLength(3);
    expect(own.playState).toBe("finished");
    expect(h1.getAnimations()).toHaveLength(0);
    expect(h1.style.opacity).toBe("0");
  });

  it("a second round finishes the first round's animations first, and its late commit still fades", async () => {
    const [h1] = board();
    boxes();
    const spy = animate();
    fadeSwap(1, () => { h1.textContent = "A"; });
    await flush();
    const first = spy.mock.results.map((r) => r.value as Animation);
    expect(first.length).toBeGreaterThan(0);
    // round 2's change lands a task later (as a react-query notify does): round 1's ghost removal must not judge it
    fadeSwap(1, () => { setTimeout(() => { h1.textContent = "B"; }, 5); });
    expect(first.every((x) => x.playState === "finished")).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    const second = on(spy, h1).slice(1);
    expect(second).toHaveLength(1);
    expect(second[0].frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });
});

describe("ML2 fadeSwap: a round before the last one is judged", () => {
  afterEach(clearBoard);
  it("a round still waiting for its commit is judged first: its containers come back, the new round covers them", async () => {
    const els = board();
    boxes();
    fadeSwap(1, () => {});                                     // round A: no commit yet, every container at 0
    expect(els.map((el) => el.style.opacity)).toEqual(["0", "0", "0"]);
    const read: string[] = [];
    const box = vi.mocked(Element.prototype.getBoundingClientRect).getMockImplementation()!;
    vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
      if (els.includes(this as HTMLElement)) read.push((this as HTMLElement).style.opacity);
      return box.call(this);
    });
    fadeSwap(1, () => { els.forEach((el, i) => { el.textContent = `新${i}`; }); });   // round B
    expect(read.every((o) => o === "")).toBe(true);           // A gave them back before B read them
    expect(ghosts()).toHaveLength(3);                          // B covers all three
    expect(els.map((el) => el.style.opacity)).toEqual(["0", "0", "0"]);
    await flush();
    expect(els.map((el) => el.style.opacity)).toEqual(["", "", ""]);
  });
});

describe("ML2 langSwitch", () => {
  afterEach(clearBoard);
  it("anim=off: not taken, no ghost", () => {
    board();
    boxes();
    setReducedSource(() => true);
    const change = vi.fn();
    expect(langSwitch(document.querySelector(".m-top>h1"), change)).toBe(false);
    expect(change).not.toHaveBeenCalled();
    expect(ghosts()).toHaveLength(0);
  });
  it("taken: the ripple is centred on the key it was given", async () => {
    const [h1, a] = board();
    boxes();
    const key = a;                                             // any element: its centre is the origin
    const spy = animate();
    expect(langSwitch(key, () => { h1.textContent = "x"; })).toBe(true);
    await flush();
    setOrigin({ x: 110, y: 60 + 15 });                         // a's box: left 10, top 60, 200 × 30
    expect(on(spy, h1)[0].opts.delay).toBe(rippleMs(h1, 1) + DUR.tap);
  });
  it("TopBar's language key passes itself as the origin", () => {
    const setLang = vi.fn();
    render(createElement(V2Context.Provider, { value: { prefs: DEFAULT_PREFS, lang: "zh", setPrefs: () => {}, resetPrefs: () => {}, setLang } },
      createElement(TopBar, { page: "now", theme: { choice: "system", setChoice: () => {} } })));
    const key = document.querySelector<HTMLButtonElement>('button[aria-label]:nth-of-type(2)')!;
    act(() => { fireEvent.click(key); });
    expect(setLang).toHaveBeenCalledTimes(1);
    expect(setLang.mock.calls[0][1]).toBe(key);
  });
});

// ---------------------------------------------------------------- Task 35: the data wave's hold (设计 §5.4)

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
const step = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
/** The probe's answers: what its query function returns next (a pending promise = a fetch that never ends). */
let answer: { a: string | Promise<string>; b: string } = { a: "a0", b: "b0" };
/** The probe's third query: a fresh answer set by hand to see whether it paints on its own. */
function Fresh() {
  const c = useQuery({ queryKey: ["probe", "c"], queryFn: () => "c0", staleTime: Infinity });
  return createElement("output", { id: "fresh" }, c.data ?? "-");
}
/** Every value the probe painted, in order (one entry per commit). */
let painted: string[] = [];
function Probe() {
  const a = useQuery({ queryKey: ["probe", "a"], queryFn: () => answer.a, staleTime: Infinity });
  const b = useQuery({ queryKey: ["probe", "b"], queryFn: () => answer.b, staleTime: Infinity });
  const v = `${a.data ?? "-"}|${b.data ?? "-"}`;
  useLayoutEffect(() => { painted.push(v); });
  return createElement("div", null, createElement("output", { id: "probe" }, v), createElement(Fresh));
}
const probe = () => document.getElementById("probe")!.textContent;
/** The shell and a probe that outlives it, on one client. */
function shell(qc: QueryClient) {
  const s = render(createElement(QueryClientProvider, { client: qc }, createElement(MobileApp)));
  render(createElement(QueryClientProvider, { client: qc }, createElement(Probe)));
  return s;
}
const langKey = () => screen.getByRole("button", { name: /^(界面语言|表示言語|Interface language)$/ });
const themeKey = () => screen.getByRole("button", { name: /^(外观：|表示：|Theme: )/ });
/** Does a fresh answer paint on its own within a few ms (= the scheduler is react-query's own again)? */
async function paintsAtOnce(qc: QueryClient, v: string): Promise<boolean> {
  act(() => { qc.setQueryData(["probe", "c"], v); });
  await step(20);
  return document.getElementById("fresh")!.textContent === v;
}

describe("ML2 data wave: hold and release", () => {
  let prefs: Prefs;
  beforeEach(async () => {
    // jsdom dispatches hashchange a task later: the last test's afterEach (hash "") and this hash would otherwise
    // arrive inside the test and flush a hold it opened. Wait (real timers) until this test's own one has been seen.
    if (window.location.hash !== "#/m/now") {
      const seen = new Promise<void>((r) => {
        const f = (e: HashChangeEvent) => { if (e.newURL.endsWith("#/m/now")) { window.removeEventListener("hashchange", f); r(); } };
        window.addEventListener("hashchange", f);
      });
      window.location.hash = "#/m/now";
      await seen;
    }
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"] });
    prefs = { ...DEFAULT_PREFS, lang: "zh" };
    answer = { a: "a0", b: "b0" };
    painted = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
      const url = String(u);
      if (url.startsWith("/api/prefs")) { if (init?.method === "PUT") prefs = JSON.parse(String(init.body)); return json(prefs); }
      if (url.startsWith("/api/weeks/")) return json({ week: "x", days: [], total_minutes: 0, unassigned: 0, hidden: 0 });
      if (url.startsWith("/api/day-plans/")) return json({ error: "no plan" }, 404);
      return json([]);
    }));
  });
  afterEach(() => { localStorage.clear(); __resetMobileOptOutForTests(); window.location.hash = ""; });

  /** Mounted, first answers in, then one language tap: the hold is open (checked: an answer does not paint). */
  async function held(qc = createQueryClient()) {
    const s = shell(qc);
    await step(500);
    expect(probe()).toBe("a0|b0");
    answer = { a: "a1", b: "b1" };
    act(() => { fireEvent.click(langKey()); });
    await step(5);
    expect(await paintsAtOnce(qc, "held")).toBe(false);
    return { qc, ...s };
  }

  it("while held, the new answers do not paint; once settled they all paint in one commit", async () => {
    const { qc } = await held();
    await step(DUR.tap + DUR.quick - 40);                      // the refetch is in, the UI wave not over: still held
    expect(probe()).toBe("a0|b0");
    await step(400);
    expect(probe()).toBe("a1|b1");
    expect(painted).not.toContain("a1|b0");                    // never half: one commit
    expect(painted).not.toContain("a0|b1");
    expect(await paintsAtOnce(qc, "z")).toBe(true);
  });

  it("path 2: a second tap while held lets the first round's data in at once", async () => {
    const { qc } = await held();
    act(() => { fireEvent.click(langKey()); });
    await step(5);
    expect(probe()).toBe("a1|b1");                             // released by the tap, before its own hold settles
    await step(SETTLE.cap);
    expect(await paintsAtOnce(qc, "z")).toBe(true);
  });

  it("path 3: hashchange flushes the hold", async () => {
    const { qc } = await held();
    act(() => { window.location.hash = "#/m/tl"; window.dispatchEvent(new HashChangeEvent("hashchange")); });
    expect(await paintsAtOnce(qc, "z")).toBe(true);
  });

  it("path 4: the theme key flushes the hold, and the theme still changes", async () => {
    const { qc } = await held();
    act(() => { fireEvent.click(themeKey()); });
    expect(await paintsAtOnce(qc, "z")).toBe(true);
    expect(localStorage.getItem("wl-m-theme")).toBe("dark");   // system → dark: the flush did not eat the change
  });

  it("path 5: unmounting the shell releases the hold", async () => {
    const { qc, unmount } = await held();
    unmount();
    await step(50);                                            // useApiLang's unmount refetch lands (a held one would not paint)
    expect(await paintsAtOnce(qc, "z")).toBe(true);
  });

  it("动效 turned off while held: the data wave places no copy and still releases", async () => {
    const { qc } = await held();
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(rect(10, 20, 200, 30));   // every container has a box
    setReducedSource(() => true);
    const added: Element[] = [];
    const mo = new MutationObserver((rs) => rs.forEach((r) => r.addedNodes.forEach((n) => { if (n instanceof Element && n.hasAttribute("data-ghost")) added.push(n); })));
    mo.observe(document.body, { subtree: true, childList: true });
    await step(DUR.tap + DUR.quick + 400);
    mo.disconnect();
    expect(probe()).toBe("a1|b1");
    expect(added).toHaveLength(0);
    expect(await paintsAtOnce(qc, "z")).toBe(true);
  });

  it("the cap: a refetch that never ends is let go after SETTLE.cap", async () => {
    const qc = createQueryClient();
    shell(qc);
    await step(500);
    answer = { a: new Promise<string>(() => {}), b: "b1" };
    act(() => { fireEvent.click(langKey()); });
    await step(5);
    expect(await paintsAtOnce(qc, "held")).toBe(false);
    await step(SETTLE.cap - 100);
    expect(probe()).toBe("a0|b0");
    await step(200);
    expect(probe()).toBe("a0|b1");
    expect(await paintsAtOnce(qc, "z")).toBe(true);
  });

  it("N3 LOW-4: an intent's settle during the hold still waits for its data, and the shell's source outlives the hold", async () => {
    const qc = createQueryClient();
    shell(qc);
    await step(500);
    let land!: (v: string) => void;
    const slow = () => new Promise<string>((r) => { land = r; });
    // a page's query under way, as a day change leaves it (the switch's cancel + refetch keep it fetching)
    function Slow({ k }: { k: string }) { useQuery({ queryKey: ["probe", k], queryFn: slow, staleTime: Infinity }); return null; }
    const s = render(createElement(QueryClientProvider, { client: qc }, createElement(Slow, { k: "slow" })));
    const h = settle({ scope: "intent", minMs: 0 });
    await step(5);
    act(() => { fireEvent.click(langKey()); });
    await step(5);
    expect(await paintsAtOnce(qc, "held")).toBe(false);                    // the hold is open
    await step(1000);
    expect(h.ended).toBe(false);                                           // still fetching: not settled
    land("s1");
    await step(100);
    expect(h.ended).toBe(true);                                            // settled on the data, not on the cap
    await step(SETTLE.cap);                                                // the hold is over too
    expect(await paintsAtOnce(qc, "z")).toBe(true);
    s.rerender(createElement(QueryClientProvider, { client: qc }, createElement(Slow, { k: "slow2" })));
    const h2 = settle({ scope: "intent", minMs: 0 });
    await step(500);
    expect(h2.ended).toBe(false);
    land("s2");
    await step(100);
    expect(h2.ended).toBe(true);                                           // the source still counts "intent"
  });

  it("first load (no tap), and prefs arriving in another language, open no hold", async () => {
    prefs = { ...DEFAULT_PREFS, lang: "ja" };
    const qc = createQueryClient();
    const swap = vi.spyOn(notifyManager, "setScheduler");
    shell(qc);
    for (let i = 0; i < 50 && document.documentElement.lang !== "ja"; i++) await step(10);
    expect(document.documentElement.lang).toBe("ja");          // checked at once: a hold would last ≥ tap + quick
    expect(await paintsAtOnce(qc, "z")).toBe(true);
    expect(swap).not.toHaveBeenCalled();
  });

  it("anim=off: a tap opens no hold", async () => {
    prefs = { ...DEFAULT_PREFS, lang: "zh", anim: "off" };
    const qc = createQueryClient();
    shell(qc);
    await step(500);
    act(() => { fireEvent.click(langKey()); });
    await step(5);
    expect(document.querySelectorAll("[data-ghost]")).toHaveLength(0);
    expect(await paintsAtOnce(qc, "z")).toBe(true);
  });
});

describe("ML2 hold: release and flush on their own", () => {
  afterEach(() => { notifyManager.setScheduler(defaultScheduler); setFetchingSource(() => 0); });

  it("langHoldRelease with nothing held leaves someone else's scheduler and fetching source alone", async () => {
    const mine = vi.fn((cb: () => void) => cb());
    const fetching = vi.fn(() => 0);
    notifyManager.setScheduler(mine);
    setFetchingSource(fetching);
    langHoldRelease();
    notifyManager.schedule(() => {});
    expect(mine).toHaveBeenCalledTimes(1);
    const h = settle({ scope: "lang", capMs: 50 });
    await h.done;
    expect(fetching).toHaveBeenCalled();
  });

  it("langHoldFlush releases and returns even when the fade throws; the error comes later; a second flush fades nothing", () => {
    expect(langSwitch(null, () => {})).toBe(true);
    langHoldOpen(new QueryClient());                           // the hold is open now
    const late = catchLate();
    const qsa = vi.spyOn(document, "querySelectorAll").mockImplementation(() => { throw new Error("fade broke"); });
    expect(() => langHoldFlush()).not.toThrow();               // setTheme goes on to change the theme
    expect(late.throwsOf("fade broke")).toHaveLength(1);
    const mine = vi.fn((cb: () => void) => cb());
    notifyManager.setScheduler(mine);                          // released: the next release must not touch it
    qsa.mockClear();
    langHoldFlush();
    expect(qsa).not.toHaveBeenCalled();
    notifyManager.schedule(() => {});
    expect(mine).toHaveBeenCalledTimes(1);
  });
});
