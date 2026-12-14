// motion r2b 设计 §4.5: <Led> glows (里 set gets fresh:true, 表 ink gets .chg) only for a text change a poll's new
// data caused. A real QueryClient watched by api/dataChange; boards fed by queries the test answers. Each "never" case
// first makes dataJustChanged() true where it matters, so it is the named guard that keeps the board from glowing.
import { QueryClient, QueryClientProvider, useMutation, useQuery } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { dataJustChanged, watchDataChanges } from "../../src/api/dataChange";
import { useApiLang } from "../../src/api/useApiLang";
import { Board } from "../../src/led/board";
import { activeIntent, beginOpening, endOpening, isOpening, swapIntent } from "../../src/motion/intent";
import { pageChanging, watchPageChanges } from "../../src/motion/page";
import { LIMIT } from "../../src/motion/tokens";
import { DEFAULT_PREFS } from "../../src/prefs/defaults";
import type { Lang } from "../../src/prefs/types";
import { V2Context, type V2Ctx } from "../../src/ui/context";
import { Led } from "../../src/ui/Led";
import { applyWorld } from "../../src/world/store";

let qc: QueryClient;
const src: Record<string, string> = {};
const held: Record<string, Promise<void> | undefined> = {};
const fn = (k: string) => async () => { const h = held[k]; if (h) await h; return { t: src[k] }; };
function Q({ k, ui = false, tier = 1 }: { k: string; ui?: boolean; tier?: 1 | 2 }) {
  const q = useQuery({ queryKey: [k], queryFn: fn(k) });
  return <div className={k}><Led text={q.data?.t ?? "--"} ui={ui} tier={tier} /></div>;
}
function Shell({ lang = "zh", children, apiLang = false }: { lang?: Lang; children: React.ReactNode; apiLang?: boolean }) {
  const ctx: V2Ctx = { prefs: { ...DEFAULT_PREFS, lang }, lang, setPrefs: () => {}, resetPrefs: () => {}, setLang: () => {} };
  return <QueryClientProvider client={qc}><V2Context.Provider value={ctx}>{apiLang ? <ApiLang lang={lang} /> : null}{children}</V2Context.Provider></QueryClientProvider>;
}
function ApiLang({ lang }: { lang: Lang }) { useApiLang(lang); return null; }

let set: MockInstance<Board["set"]>;
const step = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const cvOf = (c: HTMLElement, k: string) => c.querySelector(`.${k} canvas`)!;
const inkOf = (c: HTMLElement, k: string) => c.querySelector(`.${k} .ink`) as HTMLElement;
/** set calls on one canvas that asked for a glow */
const freshOn = (cv: Element) => set.mock.calls.filter((c, i) => (set.mock.contexts[i] as Board).cv === cv && c[1]?.fresh === true);
const anyFresh = () => set.mock.calls.some((c) => c[1]?.fresh === true);
const anyChg = (c: HTMLElement) => c.querySelectorAll(".ink.chg").length > 0;
/** a poll's answer (no mark, outside any write window) with new data for `k` */
async function pollNew(k: string, t: string) {
  src[k] = t;
  await act(async () => { await qc.refetchQueries({ queryKey: [k] }); });
}
/** `other` gets new data (dataJustChanged() turns true) and repaints; its own (rightful) glow is cleared from the spy */
async function primeOther() {
  await pollNew("other", `y${++primes}`);
  await step(300);
  expect(freshOn(document.querySelector(".other canvas")!).length).toBe(1);
  set.mockClear();
}
let primes = 0;
const rect = { left: 300, top: 400, width: 0, height: 0, right: 300, bottom: 400, x: 300, y: 400, toJSON() {} } as DOMRect;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"] });
  vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue(rect);
  vi.spyOn(HTMLSpanElement.prototype, "getBoundingClientRect").mockReturnValue(rect);
  // WAAPI for the ink (jsdom has none): the swap slide and the underline never finish on their own here
  (Element.prototype as unknown as { animate: unknown }).animate = function () { return { finished: new Promise(() => {}), cancel() {}, playState: "running" }; };
  (Element.prototype as unknown as { getAnimations: unknown }).getAnimations = () => [];
  set = vi.spyOn(Board.prototype, "set");
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  watchDataChanges(qc);
  for (const k of Object.keys(src)) delete src[k];
  for (const k of Object.keys(held)) delete held[k];
});
afterEach(() => {
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  delete (Element.prototype as unknown as { getAnimations?: unknown }).getAnimations;
  endOpening();
  qc.clear();
  vi.useRealTimers();
});

/** Board `a` (and `other`, whose poll makes dataJustChanged() true) mounted and settled; the glow spy cleared. */
async function mount(o: { world?: "ura" | "omote"; lang?: Lang; apiLang?: boolean; extra?: React.ReactNode } = {}) {
  if (o.world) applyWorld(o.world);
  src.a ??= "一"; src.other = "x";
  const r = render(<Shell lang={o.lang} apiLang={o.apiLang}><Q k="a" /><Q k="other" />{o.extra}</Shell>);
  await step(500);
  set.mockClear();
  return r;
}

describe("<Led> glow judgment (设计 §4.5)", () => {
  it("a poll answer that changed data glows: 里 set gets fresh:true, 表 ink gets .chg", async () => {
    const r = await mount();
    await pollNew("a", "二");
    await step(300);
    expect(freshOn(cvOf(r.container, "a")).length).toBe(1);
    expect(freshOn(cvOf(r.container, "other"))).toEqual([]);           // a board whose data did not change
    r.unmount(); set.mockClear(); qc.clear(); watchDataChanges(qc);
    await step(LIMIT.landed);                                            // that change's window is over

    const o = await mount({ world: "omote" });
    await pollNew("a", "三");
    await step(300);
    expect(inkOf(o.container, "a").classList.contains("chg")).toBe(true);
    expect(inkOf(o.container, "other").classList.contains("chg")).toBe(false);
  });

  it("first paint never glows, even right after a changed answer", async () => {
    const r = await mount();
    await primeOther();
    expect(dataJustChanged()).toBe(true);
    // a board that mounts in the glow window with its text (cached data, a static label): its first paint is a load
    r.rerender(<Shell><Q k="a" /><Q k="other" /><div className="b"><Led text="新" /></div></Shell>);
    await step(300);
    expect(r.container.querySelector(".b .ink")!.textContent).toBe("新");
    expect(dataJustChanged()).toBe(true);
    expect(freshOn(cvOf(r.container, "b"))).toEqual([]);
  });

  it("a language switch never glows (ui board)", async () => {
    const r = await mount({ extra: <div className="u"><Led ui text="界面" /></div> });
    await primeOther();
    r.rerender(<Shell lang="ja"><Q k="a" /><Q k="other" /><div className="u"><Led ui text="インターフェース" /></div></Shell>);
    expect(dataJustChanged()).toBe(true);
    await step(1000);
    expect(r.container.querySelector(".u .ink")!.textContent).toBe("インターフェース");
    expect(freshOn(r.container.querySelector(".u canvas")!)).toEqual([]);
  });

  it("a data board's text replaced by the language refetch never glows", async () => {
    const r = await mount({ apiLang: true });
    await primeOther();                                                  // dataJustChanged() is true for the repaint below
    let release!: () => void;
    held.a = new Promise<void>((res) => { release = res; });
    src.a = "いち";
    r.rerender(<Shell lang="ja" apiLang><Q k="a" /><Q k="other" /></Shell>);
    await step(200);                                                     // the data board redraws its old text in ja glyphs
    expect(dataJustChanged()).toBe(true);
    await step(LIMIT.landed);                                            // the refetch answers late, after that window
    release(); held.a = undefined;
    await step(300);
    expect(inkOf(r.container, "a").textContent).toBe("いち");
    expect(anyFresh()).toBe(false);
  });

  it("a world switch never glows", async () => {
    const r = await mount();
    await primeOther();
    act(() => applyWorld("omote"));
    expect(dataJustChanged()).toBe(true);
    await step(300);
    expect(anyFresh()).toBe(false);
    expect(anyChg(r.container)).toBe(false);
  });

  it("a page switch never glows: inside the slide, nor the remounted page's late answer", async () => {
    const off = watchPageChanges();
    const r = await mount();
    window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: "http://h/#/v2/now", newURL: "http://h/#/v2/tasks" }));
    expect(pageChanging()).toBe(true);
    await pollNew("a", "二");                                            // new data inside the slide
    expect(dataJustChanged()).toBe(true);
    await step(100);
    expect(pageChanging()).toBe(true);
    expect(inkOf(r.container, "a").textContent).toBe("二");
    expect(anyFresh()).toBe(false);
    await step(1000);                                                    // the switch is over
    expect(pageChanging()).toBe(false);
    // the page goes and comes back: its query is remounted with cached data, and the mount's fetch brings new data late
    r.rerender(<Shell><Q k="other" /></Shell>);
    await step(100);
    let release!: () => void;
    held.a = new Promise<void>((res) => { release = res; });
    src.a = "三";
    r.rerender(<Shell><Q k="other" /><Q k="a" /></Shell>);
    await step(300);
    expect(inkOf(r.container, "a").textContent).toBe("二");             // the cached text first
    release(); held.a = undefined;
    await step(300);
    expect(inkOf(r.container, "a").textContent).toBe("三");             // then the late answer, with new data
    expect(anyFresh()).toBe(false);
    off();
  });

  it("a remounted board never glows", async () => {
    const r = await mount();
    await primeOther();
    expect(dataJustChanged()).toBe(true);
    r.rerender(<Shell><Q k="a" tier={2} /><Q k="other" /></Shell>);    // rebuilt for a new tier, same text
    await step(300);
    r.rerender(<Shell><Q k="other" /></Shell>);
    r.rerender(<Shell><Q k="other" /><Q k="a" /></Shell>);              // a new board for the same text
    await step(300);
    expect(dataJustChanged()).toBe(true);
    expect(anyFresh()).toBe(false);
  });

  it("an in-page swap intent or the app opening never glows", async () => {
    const r = await mount();
    swapIntent(1);
    await pollNew("a", "二");
    await step(300);
    expect(activeIntent()).not.toBeNull();
    expect(inkOf(r.container, "a").textContent).toBe("二");
    expect(anyFresh()).toBe(false);
    swapIntent(1).end();
    await step(LIMIT.landed);
    beginOpening();
    await pollNew("a", "三");
    await step(300);
    expect(isOpening()).toBe(true);
    expect(inkOf(r.container, "a").textContent).toBe("三");
    expect(anyFresh()).toBe(false);
  });

  it("a minute repaint with no answer never glows", async () => {
    const r = render(<Shell><div className="m"><Led text="0:08" /></div></Shell>);
    await step(500);
    set.mockClear();
    r.rerender(<Shell><div className="m"><Led text="0:09" /></div></Shell>);
    await step(300);
    expect(set).toHaveBeenCalled();
    expect(anyFresh()).toBe(false);
  });

  it("an optimistic write or a prefs write never glows", async () => {
    const r = await mount();
    act(() => { qc.setQueryData(["a"], { t: "乐观" }); });               // an optimistic update / write-through
    act(() => { qc.setQueryData(["prefs"], { lang: "ja" }); });          // a prefs PUT's answer
    await step(300);
    expect(inkOf(r.container, "a").textContent).toBe("乐观");
    expect(anyFresh()).toBe(false);
  });

  it("a board fed by task-totals does not glow after the user links a session", async () => {
    let link!: () => Promise<unknown>;
    function Linker() {
      const m = useMutation({ mutationFn: async () => "linked", onSettled: () => qc.invalidateQueries({ queryKey: ["task-totals"] }) });
      link = () => m.mutateAsync();
      return null;
    }
    src["task-totals"] = "1.0h";
    const r = await mount({ extra: <><Q k="task-totals" /><Linker /></> });
    src["task-totals"] = "1.5h";                                         // the server recomputes the totals
    await act(async () => { await link(); });
    await step(300);
    expect(inkOf(r.container, "task-totals").textContent).toBe("1.5h");
    expect(anyFresh()).toBe(false);
  });
});
