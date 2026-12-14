import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EChart } from "../src/pages/stats/EChart";
import type { World } from "../src/prefs/types";
import { osReduced, setReducedSource } from "../src/motion/tokens";
import { __resetHoverForTests } from "../src/ui/hover";
import { applyWorld } from "../src/world/store";
import { V2TestProvider } from "./helpers";

/** A fake ECharts instance per init call; the real module never loads in jsdom. */
const ec = vi.hoisted(() => {
  type Fake = { theme: unknown; el: HTMLElement; setOption: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn>; resize: ReturnType<typeof vi.fn>;
    dispatchAction: ReturnType<typeof vi.fn>; on: ReturnType<typeof vi.fn>; off: ReturnType<typeof vi.fn>; handlers: Map<string, (e: unknown) => void>;
    isDisposed: () => boolean; afterDispose: string[] };
  const made: Fake[] = [];
  const init = vi.fn((el: HTMLElement, theme: unknown) => {
    const handlers = new Map<string, (e: unknown) => void>();
    // like ECharts, a call on a disposed instance does nothing (ECharts logs "Instance … has been disposed"): recorded here
    let gone = false;
    const afterDispose: string[] = [];
    const live = <A extends unknown[]>(name: string, f: (...a: A) => unknown) => (...a: A) => (gone ? void afterDispose.push(name) : f(...a));
    const f: Fake = { theme, el, setOption: vi.fn(live("setOption", () => { if (!el.querySelector("canvas")) el.appendChild(document.createElement("canvas")); })),
      dispose: vi.fn(() => { gone = true; }), resize: vi.fn(live("resize", () => undefined)), dispatchAction: vi.fn(live("dispatchAction", () => undefined)),
      on: vi.fn(live("on", (n: string, h: (e: unknown) => void) => handlers.set(n, h))), off: vi.fn(live("off", (n: string) => handlers.delete(n))), handlers,
      isDisposed: () => gone, afterDispose };
    made.push(f);
    return f;
  });
  return { made, init };
});
vi.mock("../src/pages/stats/viz/echarts", () => ({ init: ec.init }));
const enter = vi.hoisted(() => vi.fn());
vi.mock("../src/ink/fx", async (orig) => ({ ...(await orig<typeof import("../src/ink/fx")>()), enter }));

const opt = (world: World, cost: boolean) => ({
  series: [{ type: "bar", data: [{ value: 1, task: "T1" }, { value: 2, task: "T2" }, { value: 3, task: "T1" }] }],
  title: { text: `${world} ${cost}` },
});
const mount = (o: { hover?: boolean; option?: typeof opt; prefs?: Parameters<typeof V2TestProvider>[0]["prefs"] } = {}) =>
  render(<V2TestProvider prefs={o.prefs}><EChart option={o.option ?? opt} height={220} label="24 小时分布" onHoverTask={o.hover} /></V2TestProvider>);
const last = () => ec.made[ec.made.length - 1];

beforeEach(() => { ec.made.length = 0; ec.init.mockClear(); enter.mockClear(); __resetHoverForTests(); });
afterEach(() => { vi.unstubAllGlobals(); applyWorld("ura"); setReducedSource(osReduced); });

// §8: a chart's first option draws at once (notMerge, animation off: the stats reveal stays); every later one tweens
// over base — series paired by index ids, every component either option has replaced (one the new option drops: []).
const two = () => ({ series: [{ type: "line", data: [3, 1] }], xAxis: { type: "category" }, animationDuration: 5 });
const swap = async (o: typeof opt | typeof two = two) => {
  const { rerender } = mount();
  await waitFor(() => expect(last()?.setOption).toHaveBeenCalled());
  const n = last().setOption.mock.calls.length;
  rerender(<V2TestProvider><EChart option={o} height={220} label="24 小时分布" /></V2TestProvider>);
  await waitFor(() => expect(last().setOption.mock.calls.length).toBeGreaterThan(n));
  return last().setOption.mock.calls;
};

describe("EChart tween (§8)", () => {
  it("the first option: notMerge with ECharts' animation off, its series already carrying index ids", async () => {
    mount();
    await waitFor(() => expect(last()?.setOption).toHaveBeenCalled());
    const [o, how] = last().setOption.mock.calls[0];
    expect(how).toEqual({ notMerge: true });
    expect(o).toMatchObject({ animation: false, series: [{ id: "s0", type: "bar" }] });
  });
  it("a later option tweens: ids by index, replaceMerge over both options' components (a dropped one as []), base cubicOut", async () => {
    const calls = await swap();
    const [o, how] = calls.at(-1)!;
    expect(o.series[0].id).toBe("s0");
    expect(o.title).toEqual([]);                                       // the old option had a title, the new one none
    expect(how.replaceMerge).toEqual(expect.arrayContaining(["series", "xAxis", "title", "tooltip"]));
    expect(how.replaceMerge).not.toContain("animationDuration");      // settings are not components
    expect(how.notMerge).toBeUndefined();
    expect(o).toMatchObject({ animation: true, animationDuration: 0, animationDurationUpdate: 260, animationEasingUpdate: "cubicOut" });
  });
  it("reduced motion: every option notMerge, no tween", async () => {
    setReducedSource(() => true);
    const calls = await swap();
    const [o, how] = calls.at(-1)!;
    expect(how).toEqual({ notMerge: true });
    expect(o.animation).toBe(false);
  });
});
