import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { Board } from "../src/led/board";
import type { Seg } from "../src/led/compose";
import { langHoldArm, langHoldBegin, langRelease } from "../src/motion/langHold";
import { setOrigin } from "../src/motion/ripple";
import { setFetchingSource } from "../src/motion/settle";
import type { Lang } from "../src/prefs/types";
import { Led } from "../src/ui/Led";
import { OvLedProvider } from "../src/ui/ov/led";
import { Lit } from "../src/ui/ov/parts";
import { applyWorld } from "../src/world/store";
import { V2TestProvider } from "./helpers";

const fx = vi.hoisted(() => ({ swap: vi.fn<(el: HTMLElement, html: string, trig: "lang" | "data", move?: string) => void>() }));
vi.mock("../src/ink/fx", async (orig) => {
  const m = await orig<typeof import("../src/ink/fx")>();
  return { ...m, swap: (...a: Parameters<typeof m.swap>) => { fx.swap(...a); m.swap(...a); } };
});

// every element at (300, 400), the click at (0, 0)
const DIAG = () => Math.hypot(window.innerWidth, window.innerHeight);
const UI_MS = () => (500 / DIAG()) * 600;
const rect = { left: 300, top: 400, width: 0, height: 0, right: 300, bottom: 400, x: 300, y: 400, toJSON() {} } as DOMRect;
const step = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
let n = 0;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"] });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(rect);
  fx.swap.mockClear();
  n = 0; setFetchingSource(() => n);
  setOrigin({ x: 0, y: 0 });
});
afterEach(() => { langRelease(); vi.useRealTimers(); });

const LitIn = ({ lang, text }: { lang: Lang; text: string }) => <V2TestProvider lang={lang}><OvLedProvider><span className="c"><Lit text={text} role="btn" /></span></OvLedProvider></V2TestProvider>;
const litSwaps = (c: Element) => fx.swap.mock.calls.filter(([el]) => c.contains(el) && !el.classList.contains("ink"));

describe("表 <Lit> (§6 first wave)", () => {
  it("first text: written without an fx; a language change slides after its ripple delay; another text change: instant", async () => {
    applyWorld("omote");
    const { container, rerender } = render(<LitIn lang="zh" text="关闭" />);
    const c = container.querySelector(".c")!;
    expect(litSwaps(c)).toHaveLength(1);
    expect(litSwaps(c)[0][3]).toBe("none");
    expect(c.textContent).toBe("关闭");

    rerender(<LitIn lang="ja" text="閉じる" />);
    await step(UI_MS() - 20);
    expect(litSwaps(c)).toHaveLength(1);
    expect(c.textContent).toBe("关闭");
    await step(40);
    expect(litSwaps(c)).toHaveLength(2);
    expect(litSwaps(c)[1][3]).toBe("slide");
    expect(c.textContent).toBe("閉じる");

    rerender(<LitIn lang="ja" text="開く" />);
    expect(litSwaps(c)).toHaveLength(3);
    expect(litSwaps(c)[2][3]).toBe("none");
    expect(c.textContent).toBe("開く");
  });
  it("a first text of \"\" is still the first write: a later language change slides", async () => {
    applyWorld("omote");
    const { container, rerender } = render(<LitIn lang="zh" text="" />);
    const c = container.querySelector(".c")!;
    rerender(<LitIn lang="ja" text="閉じる" />);                  // the text arrives with the language change
    await step(UI_MS() + 20);
    expect(litSwaps(c).at(-1)![3]).toBe("slide");
    expect(c.textContent).toBe("閉じる");
  });
  it("wholly off screen at the switch: swapped at once, without an fx", async () => {
    applyWorld("omote");
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ ...rect, top: 5000, bottom: 5010, y: 5000 } as DOMRect);
    const { container, rerender } = render(<LitIn lang="zh" text="关闭" />);
    const c = container.querySelector(".c")!;
    rerender(<LitIn lang="ja" text="閉じる" />);
    expect(litSwaps(c).at(-1)![3]).toBe("none");
    expect(c.textContent).toBe("閉じる");
  });
  it("里: still the LED board, not the ink swap", async () => {
    applyWorld("ura");
    const { container } = render(<LitIn lang="zh" text="关闭" />);
    await step(0);
    expect(container.querySelector(".c canvas")).not.toBeNull();
  });
});

const textOf = (v: string | Seg[]) => (typeof v === "string" ? v : v.map((s) => s.t).join(""));
function Pair({ lang, ui, data }: { lang: Lang; ui: string; data: string }) {
  return <V2TestProvider lang={lang}><div className="u"><Led text={ui} ui /></div><div className="d"><Led text={data} /></div></V2TestProvider>;
}

describe("a second switch while the data wave is held (§6, the lab's HIGH)", () => {
  let set: MockInstance<Board["set"]>;
  beforeEach(() => { set = vi.spyOn(Board.prototype, "set"); });
  const setsOn = (cv: Element) => set.mock.calls.filter((_c, i) => (set.mock.contexts[i] as Board).cv === cv);

  it("zh → ja → en before the release: round one switches at once, round two once at its own wave; no timer left", async () => {
    const { container, rerender } = render(<Pair lang="zh" ui="界面" data="数据" />);
    await step(400);
    set.mockClear();
    const u = container.querySelector(".u canvas")!, d = container.querySelector(".d canvas")!;

    langHoldBegin();
    rerender(<Pair lang="ja" ui="画面" data="数据" />);
    await step(UI_MS() + 20);
    rerender(<Pair lang="ja" ui="画面" data="データ" />);           // ja data in, the round not over yet
    await step(20);
    expect(setsOn(u)).toHaveLength(1);
    expect(setsOn(d)).toHaveLength(0);

    langHoldBegin();                                              // the second switch
    expect(setsOn(d)).toHaveLength(1);                            // round one's held board, now (no delay)
    expect(textOf(setsOn(d)[0][0])).toBe("データ");
    rerender(<Pair lang="en" ui="Screen" data="データ" />);
    await step(UI_MS() + 20);
    expect(setsOn(u)).toHaveLength(2);
    expect(setsOn(d)).toHaveLength(1);                            // held again, for round two
    rerender(<Pair lang="en" ui="Screen" data="Data" />);
    langHoldArm(); n = 1; await step(17);
    n = 0; await step(17 * 3 + UI_MS() / 2 + 20);
    expect(setsOn(d)).toHaveLength(2);
    expect(textOf(setsOn(d)[1][0])).toBe("Data");
    expect(container.querySelector(".d .ink")!.textContent).toBe("Data");
    await step(3000);
    expect(setsOn(u)).toHaveLength(2);
    expect(setsOn(d)).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});
