import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// DL / DL2 for an ECharts view (motion r2a 设计 §7.1–7.2), on the cold path: 中文 → 日本語 in 里 with fp12-jp never
// asked for. Real langFade and real led/fonts (only FontFace / document.fonts and WAAPI stood in; the ECharts chunk is
// a fake). The chart's fade is taken at the language tap (the UI wave) and released after the deferred setOption, so a
// cut slower than SETTLE.min still fades; the old option stays until the cut is in and is set once. Real fonts also
// pin EChart's effect order: the font effect asks for the cut before the option effect reads pixelFontLoading.

const ec = vi.hoisted(() => {
  type Fake = { el: HTMLElement; setOption: ReturnType<typeof vi.fn>; afterDispose: string[]; isDisposed: () => boolean };
  const made: Fake[] = [];
  const init = vi.fn((el: HTMLElement) => {
    let gone = false;
    const afterDispose: string[] = [];
    const live = (name: string, f: (...a: unknown[]) => unknown) => (...a: unknown[]) => (gone ? void afterDispose.push(name) : f(...a));
    const f = {
      el, afterDispose, isDisposed: () => gone,
      setOption: vi.fn(live("setOption", () => { if (!el.querySelector("canvas")) el.appendChild(document.createElement("canvas")); })),
      dispose: vi.fn(() => { gone = true; }), resize: vi.fn(), dispatchAction: vi.fn(), on: vi.fn(), off: vi.fn(),
    };
    made.push(f);
    return f;
  });
  return { made, init };
});
vi.mock("../src/pages/stats/viz/echarts", () => ({ init: ec.init }));

type Anim = { el: Element; kf: Keyframe[]; cancelled: boolean };
let anims: Anim[] = [];
let gates: Map<string, () => void>;
let fails: Map<string, () => void>;

beforeEach(() => {
  ec.made.length = 0; ec.init.mockClear();
  anims = []; gates = new Map(); fails = new Map();
  vi.stubGlobal("FontFace", class {
    constructor(public family: string) {}
    load() { return new Promise((res, rej) => { gates.set(this.family, () => res(this)); fails.set(this.family, () => rej(new Error("404"))); }); }
  });
  Object.defineProperty(document, "fonts", { configurable: true, value: { add: () => {} } });
  (Element.prototype as unknown as { animate: unknown }).animate = function (this: Element, kf: Keyframe[]) {
    const a: Anim = { el: this, kf, cancelled: false };
    anims.push(a);
    return { finished: new Promise<void>(() => {}), cancel() { a.cancelled = true; } };
  };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 600, height: 220, left: 20, top: 20, right: 620, bottom: 240, x: 20, y: 20, toJSON() {} } as DOMRect);
});
afterEach(async () => {
  // Unmount before the animate stub goes: setup.ts's cleanup runs after this hook, and a late frame from a
  // still-mounted chart called el.animate on a bare jsdom (CI 44307635864, unhandled TypeError).
  cleanup();
  // …and drop rankDelay's queued frame too: setup.ts resets it only before the next test, so after a file's last
  // test it fired on a bare jsdom (CI 49246773964, `el.animate is not a function` from ink/fx enter).
  (await import("../src/motion/tokens")).__resetTokensForTests();
  (await import("../src/motion/langFade")).__resetLangFadeForTests();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  delete (document as { fonts?: unknown }).fonts;
  vi.resetModules();                                                   // led/fonts keeps its loaded set per module
});

const box = () => document.querySelector<HTMLElement>(".sv-ec")!;
const held = () => anims.some((a) => a.el === box() && !a.cancelled && a.kf.length === 2 && a.kf.every((k) => k.opacity === 0));
const reveals = () => anims.filter((a) => a.el.hasAttribute("data-ghost") && a.kf[0].opacity === 1).length;
const last = () => ec.made[ec.made.length - 1];
const sleep = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

async function setup() {
  const { EChart } = await import("../src/pages/stats/EChart");
  const { V2TestProvider } = await import("./helpers");
  const { langFadeBegin } = await import("../src/motion/langFade");
  const tokens = await import("../src/motion/tokens");
  const { applyWorld } = await import("../src/world/store");
  applyWorld("ura");
  const View = ({ lang }: { lang: "zh" | "ja" }) => (
    <V2TestProvider lang={lang}><EChart option={() => ({ series: [], title: { text: lang } })} height={220} label="x" /></V2TestProvider>
  );
  const v = render(<View lang="zh" />);
  await waitFor(() => expect(gates.has("fp12-sc")).toBe(true));
  await act(async () => { gates.get("fp12-sc")!(); });
  await waitFor(() => expect(last()?.setOption).toHaveBeenCalled());
  await sleep(50);                                                     // settled: the zh option is on the chart (1–2 sets)
  const base = last().setOption.mock.calls.length;
  expect(last().setOption.mock.calls.at(-1)![0]).toMatchObject({ title: { text: "zh" } });
  return { v, View, langFadeBegin, tokens, base };
}

describe("ECharts under a language switch, fp12-jp cold (DL2)", () => {
  it("里: the option carries the script's pixel face — 中文 zh-first, 日本語 jp-first, and back to zh-first (echarts-theme withPixelFace)", async () => {
    const ZH = '"fp12-sc","fp12-jp",monospace', JA = '"fp12-jp","fp12-sc",monospace';
    const { v, View, base } = await setup();
    expect(last().setOption.mock.calls.at(-1)![0]).toMatchObject({ textStyle: { fontFamily: ZH } });
    v.rerender(<View lang="ja" />);
    await act(async () => { gates.get("fp12-jp")!(); });
    await waitFor(() => expect(last().setOption).toHaveBeenCalledTimes(base + 1));
    expect(last().setOption.mock.calls[base][0]).toMatchObject({ title: { text: "ja" }, textStyle: { fontFamily: JA } });
    v.rerender(<View lang="zh" />);
    await waitFor(() => expect(last().setOption).toHaveBeenCalledTimes(base + 2));
    expect(last().setOption.mock.calls[base + 1][0]).toMatchObject({ title: { text: "zh" }, textStyle: { fontFamily: ZH } });
  });

  it("表: the option gets no pixel face", async () => {
    const { EChart } = await import("../src/pages/stats/EChart");
    const { V2TestProvider } = await import("./helpers");
    const { applyWorld } = await import("../src/world/store");
    applyWorld("omote");
    render(<V2TestProvider lang="ja"><EChart option={() => ({ series: [] })} height={220} label="x" /></V2TestProvider>);
    await waitFor(() => expect(last()?.setOption).toHaveBeenCalled());
    expect(last().setOption.mock.calls.at(-1)![0]).not.toHaveProperty("textStyle");
  });

  it("a cut slower than SETTLE.min: held under the ghost from the tap, the old option kept, set once when in, then revealed once", async () => {
    const { v, View, langFadeBegin, tokens, base } = await setup();
    langFadeBegin();
    v.rerender(<View lang="ja" />);
    expect(document.querySelectorAll("[data-ghost]")).toHaveLength(1);
    expect(held()).toBe(true);
    expect(last().setOption).toHaveBeenCalledTimes(base);                 // the font effect asked for fp12-jp first: no fallback set
    await sleep(tokens.SETTLE.min + 300);
    expect(last().setOption).toHaveBeenCalledTimes(base);
    expect(held()).toBe(true);
    expect(reveals()).toBe(0);
    await act(async () => { gates.get("fp12-jp")!(); });
    await waitFor(() => expect(last().setOption).toHaveBeenCalledTimes(base + 1));
    expect(last().setOption.mock.calls[base][0]).toMatchObject({ title: { text: "ja" } });
    await waitFor(() => expect(reveals()).toBe(1), { timeout: 1500 });
    expect(held()).toBe(false);
    await sleep(100);
    expect(reveals()).toBe(1);
    expect(last().setOption).toHaveBeenCalledTimes(base + 1);
  });

  it("a failed cut: the option is set once it fails and the fade is released", async () => {
    const { v, View, langFadeBegin, base } = await setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    langFadeBegin();
    v.rerender(<View lang="ja" />);
    expect(held()).toBe(true);
    await act(async () => { fails.get("fp12-jp")!(); });
    await waitFor(() => expect(last().setOption).toHaveBeenCalledTimes(base + 1));
    await waitFor(() => expect(reveals()).toBe(1), { timeout: 1500 });
    expect(held()).toBe(false);
  });

  it("reduced(): no ghost, no hold, the option set at once while the cut loads", async () => {
    const { v, View, langFadeBegin, tokens, base } = await setup();
    tokens.setReducedSource(() => true);
    try {
      langFadeBegin();
      v.rerender(<View lang="ja" />);
      await waitFor(() => expect(last().setOption).toHaveBeenCalledTimes(base + 1));
      expect(gates.has("fp12-jp")).toBe(true);                        // still loading
      expect(document.querySelectorAll("[data-ghost]")).toHaveLength(0);
      expect(anims).toHaveLength(0);
    } finally { tokens.setReducedSource(tokens.osReduced); }
  });

  it("unmounted mid-wait: the cut's arrival sets nothing on the disposed chart, nothing throws", async () => {
    const { v, View, langFadeBegin, base } = await setup();
    const err = vi.spyOn(console, "error");
    langFadeBegin();
    v.rerender(<View lang="ja" />);
    expect(held()).toBe(true);
    const chart = last();
    v.unmount();
    await act(async () => { gates.get("fp12-jp")!(); });
    await sleep(50);
    expect(chart.setOption).toHaveBeenCalledTimes(base);
    expect(chart.afterDispose).toEqual([]);
    expect(err).not.toHaveBeenCalled();
  });
});
