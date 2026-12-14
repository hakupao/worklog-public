import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { App } from "../src/App";
import { Board } from "../src/led/board";
import type { Seg } from "../src/led/compose";
import { langHoldArm, langHoldBegin, langHolding, langRelease } from "../src/motion/langHold";
import { setOrigin } from "../src/motion/ripple";
import { setFetchingSource } from "../src/motion/settle";
import { setReducedSource } from "../src/motion/tokens";
import { DEFAULT_PREFS } from "../src/prefs/defaults";
import type { Lang } from "../src/prefs/types";
import { __resetPrefsQueueForTests } from "../src/prefs/usePrefs";
import { Led } from "../src/ui/Led";
import { applyWorld } from "../src/world/store";
import { V2TestProvider } from "./helpers";

// langHoldBegin observed (V2App's call), the real module kept
const hold = vi.hoisted(() => ({ begin: vi.fn<() => void>() }));
vi.mock("../src/motion/langHold", async (orig) => {
  const m = await orig<typeof import("../src/motion/langHold")>();
  return { ...m, langHoldBegin: () => { hold.begin(); m.langHoldBegin(); } };
});

// concrete mock type (never ReturnType<typeof vi.spyOn>: its overload differs between installs)
let set: MockInstance<Board["set"]>;
const textOf = (v: string | Seg[]) => (typeof v === "string" ? v : v.map((s) => s.t).join(""));
/** The set calls one canvas's board received. */
const setsOn = (cv: Element) => set.mock.calls.filter((_c, i) => (set.mock.contexts[i] as Board).cv === cv);
const fxOf = (c: Parameters<Board["set"]>) => c[1]?.fx;

// every canvas / ink at (300, 400), the click at (0, 0): the UI wave waits 500 / diagonal × 600ms, the data wave half
const DIAG = () => Math.hypot(window.innerWidth, window.innerHeight);
const UI_MS = () => (500 / DIAG()) * 600;
const rect = { left: 300, top: 400, width: 0, height: 0, right: 300, bottom: 400, x: 300, y: 400, toJSON() {} } as DOMRect;
const step = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

function Pair({ lang, ui, data, tier = 1 }: { lang: Lang; ui: string; data: string; tier?: 1 | 2 }) {
  return <V2TestProvider lang={lang}><div className="u"><Led text={ui} ui /></div><div className="d"><Led text={data} tier={tier} /></div></V2TestProvider>;
}

describe("<Led> language switch (§6 L3)", () => {
  let n = 0;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"] });
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue(rect);
    vi.spyOn(HTMLSpanElement.prototype, "getBoundingClientRect").mockReturnValue(rect);
    set = vi.spyOn(Board.prototype, "set");
    n = 0; setFetchingSource(() => n);
  });
  afterEach(() => { langRelease(); vi.useRealTimers(); });

  async function mountZh() {
    const r = render(<Pair lang="zh" ui="界面" data="数据" />);
    await step(400);                                   // the first texts in, their entrances over
    set.mockClear();
    const [u, dd] = [r.container.querySelector(".u canvas")!, r.container.querySelector(".d canvas")!];
    return { ...r, u, d: dd };
  }

  it("里: the UI text morphs after its ripple delay; the data text holds, then switches once, with the new data, after the refetch settles", async () => {
    const { rerender, u, d } = await mountZh();
    setOrigin({ x: 0, y: 0 });
    langHoldBegin();
    rerender(<Pair lang="ja" ui="画面" data="数据" />);            // the language changed; the data is still the old one
    await step(UI_MS() - 20);
    expect(setsOn(u)).toHaveLength(0);                            // waiting for its ripple
    expect(setsOn(d)).toHaveLength(0);
    await step(40);
    expect(setsOn(u)).toHaveLength(1);
    expect(fxOf(setsOn(u)[0])).toBe("morph");
    expect(textOf(setsOn(u)[0][0])).toBe("画面");
    expect(setsOn(d)).toHaveLength(0);                            // held: no in-between draw

    rerender(<Pair lang="ja" ui="画面" data="データ" />);          // the refetch landed
    await step(50);
    expect(setsOn(d)).toHaveLength(0);
    langHoldArm(); n = 1; await step(17);
    n = 0; await step(17 * 3);
    expect(langHolding()).toBe(false);
    await step(UI_MS() / 2 + 20);
    expect(setsOn(d)).toHaveLength(1);
    expect(fxOf(setsOn(d)[0])).toBe("morph");
    expect(textOf(setsOn(d)[0][0])).toBe("データ");
    await step(2000);
    expect(setsOn(d)).toHaveLength(1);                            // never rolled a second time by the data change
    expect(setsOn(u)).toHaveLength(1);
  });

  it("表: the held data twin keeps its old text until the wave", async () => {
    applyWorld("omote");
    const { rerender, container } = await mountZh();
    langHoldBegin();
    rerender(<Pair lang="ja" ui="画面" data="データ" />);
    await step(UI_MS() + 20);
    expect(container.querySelector(".u .ink")!.textContent).toBe("画面");
    expect(container.querySelector(".d .ink")!.textContent).toBe("数据");
    langHoldArm(); n = 1; await step(17);
    n = 0; await step(17 * 3 + UI_MS() / 2 + 20);
    expect(container.querySelector(".d .ink")!.textContent).toBe("データ");
  });

  it("a held board that unmounts is dropped from the wave", async () => {
    const { rerender, d } = await mountZh();
    langHoldBegin();
    rerender(<Pair lang="ja" ui="画面" data="データ" />);
    await step(20);
    rerender(<V2TestProvider lang="ja"><div className="u"><Led text="画面" ui /></div></V2TestProvider>);
    langRelease();
    await step(1000);
    expect(setsOn(d)).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a held board rebuilt for a new tier (计划 status) still switches once, in the wave", async () => {
    const { rerender, container } = await mountZh();
    langHoldBegin();
    rerender(<Pair lang="ja" ui="画面" data="数据" />);
    await step(20);
    rerender(<Pair lang="ja" ui="画面" data="データ" tier={2} />);   // the refetch lands with a new tier
    await step(20);
    const d = container.querySelector(".d canvas")!;
    expect(setsOn(d).filter((c) => c[1]?.animate !== false)).toHaveLength(0);
    langHoldArm(); n = 1; await step(17);
    n = 0; await step(17 * 3 + UI_MS() / 2 + 20);
    const moves = setsOn(d).filter((c) => c[1]?.animate !== false);
    expect(moves).toHaveLength(1);
    expect(fxOf(moves[0])).toBe("morph");
    expect(textOf(moves[0][0])).toBe("データ");
  });

  it("a still board (the header clock) keeps ticking during the hold: its sets land at once, without an fx", async () => {
    const Clock = ({ lang, t }: { lang: Lang; t: string }) => <V2TestProvider lang={lang}><Led text={t} still /></V2TestProvider>;
    const { rerender, container } = render(<Clock lang="zh" t="15:20:05" />);
    await step(400);
    set.mockClear();
    const cv = container.querySelector("canvas")!;
    langHoldBegin();
    rerender(<Clock lang="ja" t="15:20:05" />);
    await step(0);
    rerender(<Clock lang="ja" t="15:20:06" />);
    await step(0);
    expect(langHolding()).toBe(true);
    expect(setsOn(cv).map((c) => textOf(c[0]))).toEqual(["15:20:05", "15:20:06"]);
    expect(setsOn(cv).every((c) => c[1]?.animate === false)).toBe(true);
  });

  it("reduced motion: both switch at once, no delay, no hold", async () => {
    const { rerender, u, d } = await mountZh();
    setReducedSource(() => true);
    langHoldBegin();
    expect(langHolding()).toBe(false);
    rerender(<Pair lang="ja" ui="画面" data="データ" />);
    await step(0);
    expect(setsOn(u)).toHaveLength(1);
    expect(setsOn(d)).toHaveLength(1);
    expect(textOf(setsOn(d)[0][0])).toBe("データ");
  });
});

// independent review (motion-m4) HIGH-1: a board rebuilt for new geometry while its ripple-delayed paint is pending
describe("<Led> rebuilt during its wave delay (review HIGH-1)", () => {
  let n = 0;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"] });
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue(rect);
    vi.spyOn(HTMLSpanElement.prototype, "getBoundingClientRect").mockReturnValue(rect);
    n = 0; setFetchingSource(() => n);
    setOrigin({ x: 0, y: 0 });
  });
  afterEach(() => { langRelease(); vi.useRealTimers(); });
  function P({ lang, text, tier = 1, ui = true }: { lang: Lang; text: string; tier?: 1 | 2; ui?: boolean }) {
    return <V2TestProvider lang={lang}><div className="u"><Led text={text} ui={ui} tier={tier} /></div></V2TestProvider>;
  }

  it("表 ui board rebuilt for a tier during its ripple delay: the ink still switches", async () => {
    applyWorld("omote");
    const r = render(<P lang="zh" text="界面" />);
    await step(400);
    r.rerender(<P lang="ja" text="画面" />);
    await step(20);
    r.rerender(<P lang="ja" text="画面" tier={2} />);
    await step(3000);
    expect(r.container.querySelector(".ink")!.textContent).toBe("画面");
  });

  it("表 data board rebuilt during its data-wave delay: the ink still switches", async () => {
    applyWorld("omote");
    const r = render(<P lang="zh" text="数据" ui={false} />);
    await step(400);
    langHoldBegin();
    r.rerender(<P lang="ja" text="データ" ui={false} />);
    await step(20);
    langHoldArm(); n = 1; await step(17); n = 0; await step(17 * 3);
    r.rerender(<P lang="ja" text="データ" tier={2} ui={false} />);
    await step(3000);
    expect(r.container.querySelector(".ink")!.textContent).toBe("データ");
  });

  it("里 ui board rebuilt during its ripple delay: canvas and ink both end in the new language, the canvas with the morph", async () => {
    applyWorld("ura");
    const set = vi.spyOn(Board.prototype, "set");
    const r = render(<P lang="zh" text="界面" />);
    await step(400);
    set.mockClear();
    r.rerender(<P lang="ja" text="画面" />);
    await step(20);
    r.rerender(<P lang="ja" text="画面" tier={2} />);
    await step(3000);
    expect(r.container.querySelector(".ink")!.textContent).toBe("画面");
    const moves = set.mock.calls.filter((c) => c[1]?.animate !== false);
    expect(moves.map((c) => [textOf(c[0]), c[1]?.fx])).toEqual([["画面", "morph"]]);
  });

  it("rapid 3 switches end on the last language and data, no timer left", async () => {
    applyWorld("omote");
    const r = render(<P lang="zh" text="数据" ui={false} />);
    await step(400);
    langHoldBegin(); r.rerender(<P lang="ja" text="数据" ui={false} />); await step(5);
    langHoldBegin(); r.rerender(<P lang="en" text="数据" ui={false} />); await step(5);
    langHoldBegin(); r.rerender(<P lang="zh" text="数据" ui={false} />); await step(5);
    r.rerender(<P lang="zh" text="数据2" ui={false} />);
    await step(3500);
    expect(r.container.querySelector(".ink")!.textContent).toBe("数据2");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a board wholly off screen at the switch paints at once, without an fx (no frame-wide burst at the cap)", async () => {
    applyWorld("ura");
    const off = { ...rect, top: 5000, bottom: 5010, y: 5000, height: 10 } as DOMRect;
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue(off);
    const set = vi.spyOn(Board.prototype, "set");
    const r = render(<P lang="zh" text="界面" />);
    await step(400);
    set.mockClear();
    r.rerender(<P lang="ja" text="画面" />);
    await step(0);
    expect(set.mock.calls.map((c) => [textOf(c[0]), c[1]?.animate])).toEqual([["画面", false]]);
    expect(r.container.querySelector(".ink")!.textContent).toBe("画面");
  });

  it("a world switch while held redraws the world only and keeps holding; the wave switches it once", async () => {
    applyWorld("ura");
    const set = vi.spyOn(Board.prototype, "set");
    const r = render(<P lang="zh" text="数据" ui={false} />);
    await step(400);
    set.mockClear();
    langHoldBegin();
    r.rerender(<P lang="ja" text="数据" ui={false} />);
    await step(20);
    act(() => applyWorld("omote"));
    await step(20);
    expect(set.mock.calls.filter((c) => c[1]?.animate !== false)).toHaveLength(0);
    expect(set.mock.calls.every((c) => textOf(c[0]) === "数据")).toBe(true);   // never the new text early
    expect(r.container.querySelector(".ink")!.textContent).toBe("数据");
    r.rerender(<P lang="ja" text="データ" ui={false} />);           // the refetch lands, the round still open
    await step(20);
    expect(r.container.querySelector(".ink")!.textContent).toBe("数据");
    langHoldArm(); n = 1; await step(17); n = 0; await step(17 * 3 + UI_MS() / 2 + 20);
    expect(r.container.querySelector(".ink")!.textContent).toBe("データ");
  });
});

describe("V2App setLang", () => {
  const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
  let puts: string[] = [];
  beforeEach(() => {
    __resetPrefsQueueForTests(); puts = []; hold.begin.mockClear();
    vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
      const url = String(u);
      if (url.startsWith("/api/prefs")) {
        if (init?.method === "PUT") { puts.push(String(init.body)); return json(JSON.parse(String(init.body))); }
        return json(DEFAULT_PREFS);
      }
      if (url.startsWith("/api/me")) return json({ kind: "user", email: "me@example.com" });
      return json([]);
    }));
  });
  afterEach(() => { vi.unstubAllGlobals(); window.location.hash = ""; localStorage.clear(); });
  const langItem = () => screen.getAllByText(/界面语言|表示言語/).map((el) => el.closest(".it")).find(Boolean) as HTMLElement;

  it("the language already shown: nothing (no write, no hold); another: the hold opens", async () => {
    window.location.hash = "#/v2/settings";
    render(<App />);
    await screen.findByRole("navigation", { name: "页面" }, { timeout: 5000 });
    // settle never sees the scope go quiet: a hold that opens stays open until langRelease (no race with the mocked
    // fetches, whatever the machine's speed). V2App installed its own source at mount; this replaces it.
    setFetchingSource(() => 1);
    // the click handler runs synchronously inside fireEvent: read the outcome right after it, before any frame
    fireEvent.click(within(langItem()).getByRole("button", { name: "中文" }));
    expect(hold.begin).not.toHaveBeenCalled();
    expect(langHolding()).toBe(false);
    fireEvent.click(within(langItem()).getByRole("button", { name: "日本語" }));
    expect(hold.begin).toHaveBeenCalledTimes(1);
    expect(langHolding()).toBe(true);
    langRelease();
    await waitFor(() => expect(puts.some((b) => JSON.parse(b).lang === "ja")).toBe(true));
    expect(puts.map((b) => JSON.parse(b).lang)).toEqual(["ja"]);      // the click on 中文 wrote nothing
  });

  it("?lang= showing the clicked language: it is saved (the override goes), no hold — the text does not change", async () => {
    window.location.hash = "#/v2/settings?lang=ja";
    render(<App />);
    await screen.findByRole("navigation", { name: "ページ" }, { timeout: 5000 });
    setFetchingSource(() => 1);
    fireEvent.click(within(langItem()).getByRole("button", { name: "日本語" }));
    expect(hold.begin).not.toHaveBeenCalled();
    expect(langHolding()).toBe(false);
    await waitFor(() => expect(puts.some((b) => JSON.parse(b).lang === "ja")).toBe(true));
    expect(document.documentElement.lang).toBe("ja");
  });
});
