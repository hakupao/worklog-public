import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EChart } from "../src/pages/stats/EChart";
import { setSpeedSource } from "../src/motion/tokens";
import { tooltipOf } from "../src/pages/stats/viz/echarts-theme";
import { OvLedProvider } from "../src/ui/ov/led";
import { applyWorld } from "../src/world/store";
import { V2TestProvider } from "./helpers";

// F5 follow-up: after a failed chunk load, a world switch (which re-runs the chart effect) builds the chart. Its own
// file, as EChartChunk.test.tsx: the loaded chunk is kept for the module.
const ec = vi.hoisted(() => {
  const st = { fail: true };
  const init = vi.fn(() => ({ setOption() {}, dispose() {}, isDisposed: () => false, resize() {}, on() {}, off() {}, dispatchAction() {} }));
  return { st, init };
});
vi.mock("../src/pages/stats/viz/echarts", () => {
  if (ec.st.fail) throw new Error("Failed to fetch dynamically imported module");
  return { init: ec.init };
});

const opt = () => ({ series: [{ type: "bar", data: [1, 2, 3] }] });
afterEach(() => applyWorld("ura"));

describe("EChart — a failed chunk, then a world switch", () => {
  it("drops the failure line and builds the chart on the new world's theme", async () => {
    render(<V2TestProvider><EChart option={opt} height={220} label="24 小时分布" /></V2TestProvider>);
    await waitFor(() => expect(screen.getByText("统计视图加载失败")).toBeInTheDocument());
    ec.st.fail = false;
    act(() => applyWorld("omote"));
    await waitFor(() => expect(ec.init).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("img", { name: "24 小时分布" })).toBeInTheDocument();
    expect(screen.queryByText("统计视图加载失败")).toBeNull();
  });
});

// Task 9: the tooltip box follows the world with the series (no reload)
describe("EChart — the tooltip follows the world", () => {
  it("setOption carries the 里 tooltip background, then 表's after a switch, then 里's again", async () => {
    const sets: { tooltip: { backgroundColor: string } }[] = [];
    ec.init.mockImplementation(() => ({ setOption(o: never) { sets.push(o); }, dispose() {}, isDisposed: () => false, resize() {}, on() {}, off() {}, dispatchAction() {} }) as never);
    act(() => applyWorld("ura"));
    render(<V2TestProvider><EChart option={opt} height={220} label="24 小时分布" /></V2TestProvider>);
    await waitFor(() => expect(sets.length).toBeGreaterThan(0));
    expect(sets.at(-1)!.tooltip.backgroundColor).toBe("#07080a");
    act(() => applyWorld("omote"));
    await waitFor(() => expect(sets.at(-1)!.tooltip.backgroundColor).toBe("#fbfbfa"));
    act(() => applyWorld("ura"));
    await waitFor(() => expect(sets.at(-1)!.tooltip.backgroundColor).toBe("#07080a"));
  });
});

// Step 12 fix (spec §2.6): the ECharts tip's kicker line (.m) is LED in 里 desktop; the heading and body stay type
describe("EChart — the tooltip kicker", () => {
  const tipOpt = () => ({ series: [{ type: "bar", data: [1] }], tooltip: { formatter: () => '<div class="h">SAT</div><div class="m">0h / day</div><div class="s">average of 4 days</div>' } });
  type Fmt = (p: unknown, t: string) => string | HTMLElement;
  const run = async (world: "ura" | "omote") => {
    const sets: { tooltip: { formatter: Fmt } }[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    ec.init.mockImplementation(() => ({ setOption(o: never) { sets.push(o); }, dispose() {}, isDisposed: () => false, resize() {}, on() {}, off() {}, dispatchAction() {} }) as never);
    act(() => applyWorld(world));
    render(<V2TestProvider><OvLedProvider><EChart option={tipOpt} height={220} label="weekday" /></OvLedProvider></V2TestProvider>);
    await waitFor(() => expect(sets.length).toBeGreaterThan(0));
    return sets.at(-1)!.tooltip.formatter;
  };
  it("里: one persistent element; .m holds the LED canvas, .h / .s stay text", async () => {
    const f = await run("ura");
    let el!: HTMLElement;
    act(() => { el = f({}, "") as HTMLElement; });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(el.querySelector(".m canvas")).not.toBeNull();
    expect(el.querySelector(".h")!.textContent).toBe("SAT");
    expect(el.querySelector(".s canvas")).toBeNull();
    let again!: HTMLElement;
    act(() => { again = f({}, "") as HTMLElement; });
    expect(again).toBe(el);
    vi.restoreAllMocks();
  });
  it("表: the formatter's own string, untouched", async () => {
    const f = await run("omote");
    expect(f({}, "")).toContain('<div class="m">0h / day</div>');
    vi.restoreAllMocks();
  });
  it("the tooltip moves in DUR.tap (ECharts takes seconds) in both worlds (T1)", () => {
    expect(tooltipOf("ura").transitionDuration).toBe(0.12);
    expect(tooltipOf("omote").transitionDuration).toBe(0.12);
    setSpeedSource(() => 0.5);
    try { expect(tooltipOf("ura").transitionDuration).toBe(0.24); } finally { setSpeedSource(() => 1); }
  });
});
