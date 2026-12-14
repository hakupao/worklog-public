import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rec } from "./canvas-rec";

// DL2, the cold path the review reproduces (motion r2a 设计 §7.3 第 1 条): 中文 → 日本語 in 里 when fp12-jp has never
// been asked for. Real langFade and real led/fonts; only FontFace / document.fonts and WAAPI are stood in. What must
// hold: the draw itself asks for fp12-jp; by the time that draw paints in the fallback face the old picture is already
// a ghost and the canvas is held at opacity 0; nothing is revealed before the cut arrives; then one more draw, the
// fade runs, and no canvas is made beyond the fade's ghost.

type Anim = { el: Element; kf: Keyframe[]; cancelled: boolean };
let anims: Anim[] = [];
let gates: Map<string, () => void>;
let fails: Map<string, () => void>;
let faces: string[];
let created: HTMLCanvasElement[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  anims = []; gates = new Map(); fails = new Map(); faces = []; created = [];
  vi.stubGlobal("FontFace", class {
    constructor(public family: string) { faces.push(family); }
    load() { return new Promise((res, rej) => { gates.set(this.family, () => res(this)); fails.set(this.family, () => rej(new Error("404"))); }); }
  });
  Object.defineProperty(document, "fonts", { configurable: true, value: { add: () => {} } });
  (Element.prototype as unknown as { animate: unknown }).animate = function (this: Element, kf: Keyframe[]) {
    const a: Anim = { el: this, kf, cancelled: false };
    anims.push(a);
    return { finished: new Promise<void>(() => {}), cancel() { a.cancelled = true; } };
  };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 300, height: 100, left: 40, top: 40, right: 340, bottom: 140, x: 40, y: 40, toJSON() {} } as DOMRect);
  const r = rec();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => r.ctx as never);
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((tag: string, o?: ElementCreationOptions) => {
    const el = create(tag, o);
    if (tag === "canvas") created.push(el as HTMLCanvasElement);
    return el;
  }) as typeof document.createElement);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  delete (document as { fonts?: unknown }).fonts;
  vi.resetModules();                                                   // led/fonts keeps its loaded set per module
});

const held = (el: Element) => anims.some((a) => a.el === el && !a.cancelled && a.kf.length === 2 && a.kf.every((k) => k.opacity === 0));
const revealed = () => anims.some((a) => a.el.hasAttribute("data-ghost") && a.kf[0].opacity === 1);
const micro = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

async function setup() {
  const { useCanvas } = await import("../src/chart/useCanvas");
  const { glyphOf } = await import("../src/i18n/t");
  const { loadPixelFont, noteCut } = await import("../src/led/fonts");
  const { langFadeBegin, __resetLangFadeForTests } = await import("../src/motion/langFade");
  /** One draw: what it saw when it painted (the language, a ghost on screen, the canvas held). */
  const seen: { lang: string; ghost: number; held: boolean }[] = [];
  function Cv({ lang }: { lang: "zh" | "ja" }) {
    const ref = useCanvas((x, _w, _h, _ox, _oy, el) => {
      noteCut(12, glyphOf(lang));                                     // what bits() notes for each string it draws
      x.fillText(lang, 0, 0);
      seen.push({ lang, ghost: document.querySelectorAll("canvas[data-ghost]").length, held: held(el) });
    }, [lang]);
    return <div><canvas ref={ref} data-testid="cv" /></div>;
  }
  // fp12-sc is in (the page has been showing 中文)
  const sc = loadPixelFont(12, "zh");
  gates.get("fp12-sc")!();
  await sc;
  return { Cv, seen, langFadeBegin, __resetLangFadeForTests };
}

describe("中文 → 日本語 in 里, fp12-jp never asked for (DL2 cold path)", () => {
  it("held under the ghost from the first fallback paint, nothing revealed before the cut; one more draw, then the fade", async () => {
    const { Cv, seen, langFadeBegin, __resetLangFadeForTests } = await setup();
    const v = render(<Cv lang="zh" />);
    const cv = v.getByTestId("cv");
    expect(seen).toEqual([{ lang: "zh", ghost: 0, held: false }]);
    created = [];
    langFadeBegin();                                                   // setLang
    v.rerender(<Cv lang="ja" />);
    expect(faces).toEqual(["fp12-sc", "fp12-jp"]);                     // asked for by the draw itself
    expect(seen.slice(1)).toEqual([{ lang: "ja", ghost: 1, held: true }]);   // the fallback paint: already hidden
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });   // well past the ripple time
    expect(revealed()).toBe(false);
    expect(held(cv)).toBe(true);
    await act(async () => { gates.get("fp12-jp")!(); await micro(); });
    expect(seen.slice(1).map((s) => s.lang)).toEqual(["ja", "ja"]);    // one more draw, in the cut
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(revealed()).toBe(true);
    expect(held(cv)).toBe(false);
    expect(created.filter((c) => !c.hasAttribute("data-ghost"))).toHaveLength(0);   // no snapshot: only the ghost
    expect(created).toHaveLength(1);
    __resetLangFadeForTests();
  });

  it("a second tap (back to 中文) while waiting for fp12-jp: one ghost, drawn at once in fp12-sc and revealed; fp12-jp's arrival draws nothing", async () => {
    const { Cv, seen, langFadeBegin, __resetLangFadeForTests } = await setup();
    const v = render(<Cv lang="zh" />);
    created = [];
    langFadeBegin();
    v.rerender(<Cv lang="ja" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    langFadeBegin();
    v.rerender(<Cv lang="zh" />);
    expect(document.querySelectorAll("canvas[data-ghost]")).toHaveLength(1);
    expect(seen.slice(1).map((s) => s.lang)).toEqual(["ja", "zh"]);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(revealed()).toBe(true);
    await act(async () => { gates.get("fp12-jp")!(); await micro(); });
    expect(seen.slice(1).map((s) => s.lang)).toEqual(["ja", "zh"]);
    expect(created).toHaveLength(1);
    __resetLangFadeForTests();
  });

  it("a slow cut (past the fade's d(SETTLE.cap) × 2): the cap reveals the fallback picture; the cut's arrival draws once more, nothing else", async () => {
    const { Cv, seen, langFadeBegin, __resetLangFadeForTests } = await setup();
    const { SETTLE } = await import("../src/motion/tokens");
    const v = render(<Cv lang="zh" />);
    const cv = v.getByTestId("cv");
    created = [];
    langFadeBegin();
    v.rerender(<Cv lang="ja" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(SETTLE.cap * 2 - 1); });
    expect(revealed()).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(revealed()).toBe(true);                                     // 设计 §7.3 第 5 条: the fallback frame shows
    expect(held(cv)).toBe(false);
    expect(seen.slice(1).map((s) => s.lang)).toEqual(["ja"]);
    await act(async () => { gates.get("fp12-jp")!(); await micro(); });
    expect(seen.slice(1).map((s) => s.lang)).toEqual(["ja", "ja"]);    // redrawn in the cut, once
    expect(held(cv)).toBe(false);
    expect(created).toHaveLength(1);
    __resetLangFadeForTests();
  });

  it("a failed cut: the draw is not blocked — drawn again once it fails, the fade runs, the cut asked for once", async () => {
    const { Cv, seen, langFadeBegin, __resetLangFadeForTests } = await setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const v = render(<Cv lang="zh" />);
    langFadeBegin();
    v.rerender(<Cv lang="ja" />);
    await act(async () => { fails.get("fp12-jp")!(); await micro(); });
    expect(seen.slice(1).map((s) => s.lang)).toEqual(["ja", "ja"]);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(revealed()).toBe(true);
    expect(faces.filter((f) => f === "fp12-jp")).toHaveLength(1);
    v.rerender(<Cv lang="ja" />);                                       // a later redraw does not wait on it again
    __resetLangFadeForTests();
  });

  it("a failed cut on the first draw: blank while asked for, then drawn (not left blank)", async () => {
    const { Cv, seen } = await setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<Cv lang="ja" />);
    expect(seen.map((s) => s.lang)).toEqual(["ja"]);                   // the collecting draw, cleared
    await act(async () => { fails.get("fp12-jp")!(); await micro(); });
    expect(seen.map((s) => s.lang)).toEqual(["ja", "ja"]);
  });
});
