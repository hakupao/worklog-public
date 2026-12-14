// motion r2b 设计 §6 (MQ3): every <Led clip> crawls its whole text when it does not fit, staggered, 15 fps — 里 by the
// board (Board.crawl), 表 by the ink twin's scrollLeft. Real <Led>s; the canvas box and the ink's scroll / client
// widths are the test's: an ink is `text length × charW` wide inside a box `box` wide.
import { act, fireEvent, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { Board, CRAWL, CRAWL_FRAME_MS } from "../../src/led/board";
import { osReduced, setReducedSource } from "../../src/motion/tokens";
import { DEFAULT_PREFS } from "../../src/prefs/defaults";
import { V2Context, type V2Ctx } from "../../src/ui/context";
import { Led, type LedProps } from "../../src/ui/Led";
import { LedLines } from "../../src/ui/LedLines";
import { marqueeResync } from "../../src/ui/marquee";
import { applyWorld, resetWorldStore } from "../../src/world/store";

// every character lights a solid block 2 columns wide (jsdom has no canvas to draw the pixel font)
vi.mock("../../src/led/bits", () => ({
  bits: (text: string, size: number) => ({ w: Array.from(text).length * 2, h: size, on: new Uint8Array(Array.from(text).length * 2 * size).fill(1) }),
  __clearBitsCache: () => {},
}));

function Shell({ children }: { children: ReactNode }) {
  const ctx: V2Ctx = { prefs: DEFAULT_PREFS, lang: "zh", setPrefs: () => {}, resetPrefs: () => {}, setLang: () => {} };
  return <V2Context.Provider value={ctx}>{children}</V2Context.Provider>;
}
const LONG = "一二三四五六七八九十甲乙丙丁戊己庚辛壬癸";   // 20 characters
const lines = (texts: string[], o: Partial<LedProps> = {}) => <Shell>{texts.map((t, i) => <div key={i} className={`r${i}`}><Led clip text={t} {...o} /></div>)}</Shell>;

// (the width stand-in reads the text through the prototype, so a test can count the marquee's own reads)
const TEXT = Object.getOwnPropertyDescriptor(Node.prototype, "textContent")!;
let charW = 10, box = 100;                       // 表: an ink of n characters is n × charW wide inside `box`
let cvW = 40;                                    // 里: the canvas box (20 dots across)
let crawl: MockInstance<Board["crawl"]>, crawlOff: MockInstance<Board["crawlOff"]>, set: MockInstance<Board["set"]>;
/** rAF requests made by ui/marquee.ts (told apart by the requesting stack) */
let marqueeRafs = 0;
type FakeAnim = { finished: Promise<void>; cancel: () => void; playState: string };
let inkAnims: FakeAnim[] = [];
const step = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const ink = (c: HTMLElement, i: number) => c.querySelector(`.r${i} .ink`) as HTMLElement;
const cv = (c: HTMLElement, i: number) => c.querySelector(`.r${i} canvas`) as HTMLCanvasElement;
const boardOf = (c: HTMLElement, i: number) => set.mock.contexts.filter((b) => (b as Board).cv === cv(c, i)).at(-1) as Board;
const shownText = (c: HTMLElement, i: number) => {
  const k = set.mock.contexts.map((b, j) => ({ b: b as Board, j })).filter((x) => x.b.cv === cv(c, i)).at(-1)!.j;
  const v = set.mock.calls[k][0];
  return typeof v === "string" ? v : v.map((s) => s.t).join("");
};
const scroll = (b: Board) => (b as unknown as { scroll: number }).scroll;
const holds = () => crawl.mock.calls.map((c) => c[0]);

beforeEach(() => {
  charW = 10; box = 100; cvW = 40; marqueeRafs = 0; inkAnims = [];
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"] });
  const raf = window.requestAnimationFrame.bind(window);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { if (/src[\\/]ui[\\/]marquee\.ts/.test(new Error().stack ?? "")) marqueeRafs++; return raf(cb); });
  vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ left: 0, top: 0, width: cvW, height: 30, right: cvW, bottom: 30, x: 0, y: 0, toJSON() {} }) as DOMRect);
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) { return this.classList.contains("ink") ? (TEXT.get!.call(this) ?? "").length * charW : 0; });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) { return this.classList.contains("ink") ? box : 0; });
  (Element.prototype as unknown as { animate: unknown }).animate = function () { return { finished: new Promise(() => {}), cancel() {}, playState: "running" }; };
  (Element.prototype as unknown as { getAnimations: unknown }).getAnimations = function (this: Element) { return this.classList.contains("ink") ? inkAnims : []; };
  crawl = vi.spyOn(Board.prototype, "crawl"); crawlOff = vi.spyOn(Board.prototype, "crawlOff"); set = vi.spyOn(Board.prototype, "set");
});
afterEach(() => {
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  delete (Element.prototype as unknown as { getAnimations?: unknown }).getAnimations;
  setReducedSource(osReduced);
  localStorage.removeItem("wl-degrade");
  delete document.documentElement.dataset.font;
  act(() => resetWorldStore());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** `texts` as <Led clip> rows in `world`, painted */
async function mount(texts: string[], world: "ura" | "omote" = "ura", o: Partial<LedProps> = {}) {
  act(() => applyWorld(world));
  const r = render(lines(texts, o));
  await step(50);
  return r;
}

describe("MQ3: every <Led clip> (设计 §6.1, §6.2)", () => {
  it("every <Led clip> registers by itself and unregisters on unmount (call sites unchanged)", async () => {
    const r = render(<Shell>
      <div className="r0"><Led clip text={LONG} /></div>
      <div className="r1"><Led text={LONG} /></div>
      <div className="r2"><Led fit text="1.0h" /></div>
      <div className="r3"><LedLines text="短" /></div>
    </Shell>);
    await step(50);
    const crawled = new Set(crawl.mock.contexts.map((b) => (b as Board).cv));
    expect(crawled.has(cv(r.container, 0))).toBe(true);        // a plain <Led clip>
    expect(crawled.has(cv(r.container, 3))).toBe(true);        // LedLines' lines are <Led clip> too
    expect(crawled.has(cv(r.container, 1))).toBe(false);       // not clip: the hover marquee as before
    expect(crawled.has(cv(r.container, 2))).toBe(false);
    const n = crawlOff.mock.calls.length;
    r.unmount();
    expect(crawlOff.mock.calls.length).toBe(n + 2);             // each clip board's cleanup
  });

  it("canCrawl: 里 unclips and crawls with autoHold", async () => {
    const r = await mount([LONG]);
    expect(holds()).toEqual([CRAWL.firstHold]);
    expect(shownText(r.container, 0)).toBe(LONG);               // the whole text, no 「…」
    const b = boardOf(r.container, 0);
    while (b.t < 1) await step(10);                              // its entrance roll
    await step(CRAWL.firstHold - 100);                           // then its own hold
    expect(scroll(b)).toBe(0);
    await step(100 + 10 * CRAWL.dotMs);
    expect(scroll(b)).toBeGreaterThan(0);
  });

  it("canCrawl: 表 ink scrolls", async () => {
    const r = await mount([LONG], "omote");
    const el = ink(r.container, 0);
    expect(el.textContent).toBe(LONG);
    await step(CRAWL.firstHold + 20 * CRAWL.dotMs);
    expect(el.scrollLeft).toBeGreaterThan(0);
    expect(el.style.textOverflow).toBe("clip");
  });

  it("starts are staggered by registration order", async () => {
    const r = await mount([LONG, LONG, LONG], "omote");
    expect(holds()).toEqual([]);                                 // 表: the boards do not crawl
    const started: (number | null)[] = [null, null, null];
    for (let t = 0; t < 3000; t += 50) {
      await step(50);
      for (let i = 0; i < 3; i++) if (started[i] === null && ink(r.container, i).scrollLeft > 0) started[i] = t;
    }
    expect(started.every((s) => s !== null)).toBe(true);
    expect(started[1]! - started[0]!).toBeGreaterThanOrEqual(CRAWL.firstHold - 100);
    expect(started[2]! - started[1]!).toBeGreaterThanOrEqual(CRAWL.firstHold - 100);
    r.unmount();
    await mount([LONG, LONG, LONG]);
    expect(holds()).toEqual([4, 5, 6].map((k) => CRAWL.firstHold * k));   // 里: the order goes on (idx % 8)
  });

  it("reduced(): stays clipped, no crawl", async () => {
    setReducedSource(() => true);
    const r = await mount([LONG]);
    expect(crawl).not.toHaveBeenCalled();
    expect(shownText(r.container, 0).endsWith("…")).toBe(true);
    const o = await mount([LONG], "omote");
    await step(3000);
    expect(ink(o.container, 0).scrollLeft).toBe(0);
    expect(marqueeRafs).toBe(0);
  });

  it("degrade 2: stays clipped, no crawl", async () => {
    localStorage.setItem("wl-degrade", "2");
    const r = await mount([LONG]);
    expect(crawl).not.toHaveBeenCalled();
    expect(shownText(r.container, 0).endsWith("…")).toBe(true);
    localStorage.setItem("wl-degrade", "1");                    // level 1 still crawls
    r.unmount();
    await mount([LONG]);
    expect(crawl).toHaveBeenCalled();
  });

  it("marqueeResync after anim=off re-clips and resets scrollLeft", async () => {
    const r = await mount([LONG], "omote");
    const el = ink(r.container, 0);
    await step(CRAWL.firstHold + 20 * CRAWL.dotMs);
    expect(el.scrollLeft).toBeGreaterThan(0);
    setReducedSource(() => true);
    act(() => marqueeResync());
    expect(el.scrollLeft).toBe(0);
    expect(el.style.textOverflow).toBe("");                     // the stylesheet's 「…」 again
    const u = await mount([LONG]);
    expect(shownText(u.container, 0).endsWith("…")).toBe(true);
    const n = crawl.mock.calls.length;
    setReducedSource(osReduced);
    act(() => marqueeResync());
    expect(shownText(u.container, 0)).toBe(LONG);              // and back on: unclipped, crawling again
    expect(crawl.mock.calls.length).toBeGreaterThan(n);
  });

  it("reduced() turned on mid-scroll with no resync: the next frame stops it (表)", async () => {
    const r = await mount([LONG], "omote");
    const el = ink(r.container, 0);
    await step(CRAWL.firstHold + 20 * CRAWL.dotMs);
    expect(el.scrollLeft).toBeGreaterThan(0);
    setReducedSource(() => true);                                // (no marqueeResync, no matchMedia event)
    await step(100);
    expect(el.scrollLeft).toBe(0);
    expect(el.style.textOverflow).toBe("");
    const n = marqueeRafs;
    await step(1000);
    expect(marqueeRafs).toBe(n);
  });

  it("a matchMedia change does the same", async () => {
    let matches = false;
    const ls = new Set<() => void>();
    vi.stubGlobal("matchMedia", () => ({ get matches() { return matches; }, addEventListener: (_: string, f: () => void) => ls.add(f), removeEventListener: (_: string, f: () => void) => ls.delete(f) }));
    const r = await mount([LONG], "omote");
    const el = ink(r.container, 0);
    await step(CRAWL.firstHold + 20 * CRAWL.dotMs);
    expect(el.scrollLeft).toBeGreaterThan(0);
    matches = true;
    act(() => { for (const f of ls) f(); });
    expect(el.scrollLeft).toBe(0);
    expect(el.style.textOverflow).toBe("");
    await step(3000);
    expect(el.scrollLeft).toBe(0);
  });

  it("a world switch swaps engines", async () => {
    const r = await mount([LONG]);
    const b = boardOf(r.container, 0), el = ink(r.container, 0);
    expect(crawl).toHaveBeenCalledTimes(1);
    act(() => applyWorld("omote"));
    await step(CRAWL.firstHold + 20 * CRAWL.dotMs);
    expect(crawlOff.mock.contexts).toContain(b);                // the board stops
    expect(el.scrollLeft).toBeGreaterThan(0);                   // the ink scrolls
    const n = crawl.mock.calls.length;
    act(() => applyWorld("ura"));
    await step(100);
    expect(crawl.mock.calls.length).toBe(n + 1);
    expect(el.scrollLeft).toBe(0);
    expect(el.style.textOverflow).toBe("");
  });
});

describe("MQ3: world switch orders", () => {
  it("a world switch whose attribute change is seen before <Led>'s world paint ends the same way", async () => {
    const r = await mount([LONG]);
    const b = boardOf(r.container, 0), el = ink(r.container, 0);
    applyWorld("omote");                                         // outside act: React has not painted yet
    await Promise.resolve(); await Promise.resolve();            // the MutationObserver's microtask first
    expect(crawlOff.mock.contexts).toContain(b);
    await step(CRAWL.firstHold + 20 * CRAWL.dotMs);               // then the paint
    expect(el.scrollLeft).toBeGreaterThan(0);
    expect(el.style.textOverflow).toBe("clip");
    expect(shownText(r.container, 0)).toBe(LONG);               // still unclipped
  });
});

describe("MQ3 表: the ink engine (设计 §6.3)", () => {
  it("表: the scroll moves at most 15 times a second", async () => {
    const r = await mount([LONG.repeat(4)], "omote");
    const el = ink(r.container, 0);
    await step(CRAWL.firstHold + 200);
    let writes = 0, x = el.scrollLeft;
    Object.defineProperty(el, "scrollLeft", { configurable: true, get: () => x, set: (v: number) => { writes++; x = v; } });
    await step(1000);
    expect(x).toBeGreaterThan(0);
    expect(writes).toBeLessThanOrEqual(16);
    expect(writes).toBeGreaterThanOrEqual(10);
  });

  it("表: the loop reads a row's text and writes its text-overflow at most 15 times a second (O3 review LOW-3)", async () => {
    const r = await mount([LONG.repeat(4)], "omote");
    const el = ink(r.container, 0);
    await step(CRAWL.firstHold + 200);
    expect(el.style.textOverflow).toBe("clip");
    const own = () => /src[\\/]ui[\\/]marquee\.ts/.test(new Error().stack ?? "");
    const get = Object.getOwnPropertyDescriptor(Node.prototype, "textContent")!;
    let reads = 0, writes = 0;
    Object.defineProperty(el, "textContent", { configurable: true, get() { if (own()) reads++; return get.get!.call(this); }, set(v: string) { get.set!.call(this, v); } });
    const st = el.style, set = st.setProperty.bind(st);
    vi.spyOn(st, "setProperty").mockImplementation((k: string, v: string | null, p?: string) => { if (k === "text-overflow" && own()) writes++; set(k, v, p); });
    let tov = st.textOverflow;
    Object.defineProperty(st, "textOverflow", { configurable: true, get: () => tov, set: (v: string) => { if (own()) writes++; tov = v; } });
    await step(1000);
    expect(el.scrollLeft).toBeGreaterThan(0);
    expect(reads).toBeLessThanOrEqual(16);
    expect(reads).toBeGreaterThanOrEqual(10);
    expect(writes).toBe(0);                                      // already "clip": not written again
  });

  it("表: a row whose box narrows (relayout) starts scrolling", async () => {
    const cbs: ResizeObserverCallback[] = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(private cb: ResizeObserverCallback) { cbs.push(cb); }
      observe() { this.cb([], this as unknown as ResizeObserver); }   // once on observe(), as browsers do
      unobserve() {}
      disconnect() {}
    });
    box = 1000;
    const r = await mount([LONG], "omote");
    await step(3000);
    const el = ink(r.container, 0), n = marqueeRafs;
    expect(el.scrollLeft).toBe(0);
    box = 100;
    act(() => { for (const cb of cbs) cb([], {} as ResizeObserver); });
    await step(CRAWL.firstHold + 20 * CRAWL.dotMs);
    expect(marqueeRafs).toBeGreaterThan(n);
    expect(el.scrollLeft).toBeGreaterThan(0);
  });

  it("表: rows that fit leave no rAF", async () => {
    const r = await mount(["短", "也短"], "omote");
    await step(500);
    const n = marqueeRafs;
    await step(1000);
    expect(marqueeRafs).toBe(n);
    expect(ink(r.container, 0).style.textOverflow).toBe("");
  });

  it("表: a text that grows (marqueeTouch) starts scrolling", async () => {
    const r = await mount(["短"], "omote");
    await step(500);
    const n = marqueeRafs;
    r.rerender(lines([LONG]));
    await step(CRAWL.firstHold + 20 * CRAWL.dotMs);
    expect(marqueeRafs).toBeGreaterThan(n);
    expect(ink(r.container, 0).scrollLeft).toBeGreaterThan(0);
  });

  it("表: a new text scrolls from the start after autoHold", async () => {
    const r = await mount([LONG], "omote");
    const el = ink(r.container, 0);
    await step(CRAWL.firstHold + 20 * CRAWL.dotMs);
    expect(el.scrollLeft).toBeGreaterThan(0);
    r.rerender(lines([`${LONG}子`]));
    await step(CRAWL_FRAME_MS + 20);                             // (judged on the loop's next 15 fps frame)
    expect(el.scrollLeft).toBe(0);
    await step(CRAWL.firstHold - 200 - CRAWL_FRAME_MS);
    expect(el.scrollLeft).toBe(0);
    await step(200 + 10 * CRAWL.dotMs);
    expect(el.scrollLeft).toBeGreaterThan(0);
  });

  it("表: a row that stops fitting after the web font loads (loadingdone) is woken and scrolls", async () => {
    const fonts = new EventTarget();
    Object.defineProperty(document, "fonts", { value: fonts, configurable: true });
    try {
      charW = 4;                                                 // the fallback face: 20 × 4 = 80 fits in 100
      const r = await mount([LONG], "omote");
      await step(3000);
      const el = ink(r.container, 0), n = marqueeRafs;
      expect(el.scrollLeft).toBe(0);
      charW = 10;                                                // the web font is wider
      act(() => { fonts.dispatchEvent(new Event("loadingdone")); });
      await step(CRAWL.firstHold + 20 * CRAWL.dotMs);
      expect(marqueeRafs).toBeGreaterThan(n);
      expect(el.scrollLeft).toBeGreaterThan(0);
    } finally {
      delete (document as unknown as { fonts?: unknown }).fonts;
    }
  });

  it("表: a data-font change wakes every row", async () => {
    charW = 4;
    const r = await mount([LONG, LONG], "omote");
    await step(3000);
    charW = 10;
    act(() => { document.documentElement.dataset.font = "serif"; });
    await step(2 * CRAWL.firstHold + 20 * CRAWL.dotMs);
    expect(ink(r.container, 0).scrollLeft).toBeGreaterThan(0);
    expect(ink(r.container, 1).scrollLeft).toBeGreaterThan(0);
  });

  it("表: marqueeTouch after the swap slide finishes", async () => {
    const r = await mount(["短"], "omote");
    await step(500);
    const el = ink(r.container, 0);
    // the new text slides in; while it does, the row measures as fitting (its old box), and wakes when the slide ends
    let end!: () => void;
    const slide: FakeAnim = { finished: new Promise<void>((res) => { end = res; }), cancel() {}, playState: "running" };
    inkAnims = [slide];
    box = 10_000;
    r.rerender(lines([LONG]));
    await step(2000);
    expect(el.scrollLeft).toBe(0);
    const n = marqueeRafs;
    box = 100; inkAnims = [];
    await act(async () => { end(); await Promise.resolve(); });
    await step(CRAWL.firstHold + 20 * CRAWL.dotMs);
    expect(marqueeRafs).toBeGreaterThan(n);
    expect(el.scrollLeft).toBeGreaterThan(0);
  });

  it("表: a finished swap's restored text is what the row measures: a later wake does not restart the crawl", async () => {
    const r = await mount(["短"], "omote");
    await step(500);
    const el = ink(r.container, 0);
    // ink/fx's own slide: animate() and getAnimations() give the same animation, so its end restores the DOM (done())
    let end!: () => void;
    const slide: FakeAnim = { finished: new Promise<void>((res) => { end = res; }), cancel() {}, playState: "running" };
    (Element.prototype as unknown as { animate: unknown }).animate = function () { return slide; };
    inkAnims = [slide];
    box = 10_000;                                                // while it slides the row measures as fitting
    r.rerender(lines([LONG]));
    await step(200);
    expect(el.querySelector(".ink-ghost")).not.toBeNull();       // staged: the new text and the old one's ghost
    box = 100; inkAnims = [];
    await act(async () => { end(); for (let i = 0; i < 10; i++) await Promise.resolve(); });
    expect(el.querySelector(".ink-ghost")).toBeNull();           // restored
    await step(CRAWL.firstHold + 30 * CRAWL.dotMs);
    const x = el.scrollLeft;
    expect(x).toBeGreaterThan(0);
    act(() => { document.documentElement.dataset.font = "serif"; });   // a wake with the same text
    await step(100);
    expect(el.scrollLeft).toBeGreaterThanOrEqual(x);
  });

  it("表: a cancelled swap still wakes the row; an unmounted one does nothing", async () => {
    const r = await mount(["短"], "omote");
    await step(500);
    const el = ink(r.container, 0);
    let fail!: () => void;
    inkAnims = [{ finished: new Promise<void>((_, rej) => { fail = () => rej(new DOMException("cancelled", "AbortError")); }), cancel() {}, playState: "running" }];
    box = 10_000;
    r.rerender(lines([LONG]));
    await step(2000);
    box = 100; inkAnims = [];
    await act(async () => { fail(); await Promise.resolve(); });
    await step(CRAWL.firstHold + 20 * CRAWL.dotMs);
    expect(el.scrollLeft).toBeGreaterThan(0);
    // unmounted while its slide runs: the late finish touches nothing, and no loop is left
    let end!: () => void;
    inkAnims = [{ finished: new Promise<void>((res) => { end = res; }), cancel() {}, playState: "running" }];
    r.rerender(lines([`${LONG}子`]));
    await step(20);
    r.unmount();
    await act(async () => { end(); await Promise.resolve(); });
    const n = marqueeRafs;
    await step(1000);
    expect(marqueeRafs).toBe(n);
  });

  it("表: an idle row keeps its ellipsis (text-overflow is not clip)", async () => {
    const r = await mount(["短", LONG], "omote");
    await step(CRAWL.firstHold * 2 + 20 * CRAWL.dotMs);
    expect(ink(r.container, 0).style.textOverflow).toBe("");     // fits: the stylesheet's ellipsis stays in force
    expect(ink(r.container, 1).style.textOverflow).toBe("clip"); // crawling
    box = 1000;                                                  // the window widened: it fits now
    act(() => marqueeResync());
    r.rerender(lines(["短", `${LONG}子`]));
    await step(500);
    expect(ink(r.container, 1).style.textOverflow).toBe("");
    expect(ink(r.container, 1).scrollLeft).toBe(0);
  });

  it("the last line's unmount takes the listeners away (fonts, matchMedia, the attribute observer)", async () => {
    const fonts = new EventTarget(), mq = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    Object.defineProperty(document, "fonts", { value: fonts, configurable: true });
    vi.stubGlobal("matchMedia", () => mq);
    const off = vi.spyOn(fonts, "removeEventListener"), disc = vi.spyOn(MutationObserver.prototype, "disconnect");
    try {
      const r = await mount([LONG, LONG], "omote");
      expect(mq.addEventListener).toHaveBeenCalledTimes(1);      // once for every line
      r.rerender(lines([LONG]));                                 // one line left: still listening
      await step(50);
      expect(off).not.toHaveBeenCalled();
      r.unmount();
      expect(off).toHaveBeenCalledWith("loadingdone", expect.any(Function));
      expect(mq.removeEventListener).toHaveBeenCalledWith("change", expect.any(Function));
      expect(disc).toHaveBeenCalled();
    } finally {
      delete (document as unknown as { fonts?: unknown }).fonts;
    }
  });

  it("unmount mid-scroll leaves no rAF", async () => {
    const r = await mount([LONG], "omote");
    await step(CRAWL.firstHold + 20 * CRAWL.dotMs);
    expect(ink(r.container, 0).scrollLeft).toBeGreaterThan(0);
    r.unmount();
    await step(50);
    const n = marqueeRafs;
    await step(1000);
    expect(marqueeRafs).toBe(n);
  });
});

describe("non-clip boards", () => {
  it("hover marquee on non-clip boards is unchanged", async () => {
    const r = render(<Shell><div className="r0"><Led text={LONG} /></div></Shell>);
    await step(50);
    const b = boardOf(r.container, 0), hover = vi.spyOn(b, "hover");
    expect(crawl).not.toHaveBeenCalled();
    expect(b.marquee).toBe(true);
    expect(shownText(r.container, 0)).toBe(LONG);
    await step(3000);
    expect(scroll(b)).toBe(0);                                   // no crawl without a hover
    fireEvent.pointerEnter(cv(r.container, 0));
    expect(hover).toHaveBeenCalledWith(true);
    await step(CRAWL.firstHold + 10 * CRAWL.dotMs);
    expect(scroll(b)).toBeGreaterThan(0);
    fireEvent.pointerLeave(cv(r.container, 0));
    expect(scroll(b)).toBe(0);
  });
});
