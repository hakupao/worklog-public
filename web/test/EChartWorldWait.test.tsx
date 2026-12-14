import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EChart } from "../src/pages/stats/EChart";
import { applyWorld } from "../src/world/store";
import { vtWait } from "../src/world/transitions";
import { V2TestProvider } from "./helpers";

// Design §7: while the world VT's update callback settles, a chart rebuilt on the new world puts "my option is set"
// into vtWait, which the callback awaits (capped), so the new snapshot shows the new theme. `settling` is controlled
// here directly. `stuck`: the chart reports itself disposed, so its option is never set (EChart skips a disposed
// chart) — no shared gate, every case stands alone.
const st = vi.hoisted(() => ({ settling: false, stuck: false, sets: [] as unknown[] }));
vi.mock("../src/world/transitions", async (orig) => ({ ...(await orig<typeof import("../src/world/transitions")>()), isWorldSettling: () => st.settling }));
vi.mock("../src/pages/stats/viz/echarts", () => ({
  init: () => ({ setOption(o: unknown) { st.sets.push(o); }, dispose() {}, isDisposed: () => st.stuck, resize() {}, on() {}, off() {}, dispatchAction() {} }),
}));

const opt = () => ({ series: [{ type: "bar", data: [1, 2, 3] }] });
const mount = () => render(<V2TestProvider><EChart option={opt} height={220} label="24 小时分布" /></V2TestProvider>);
const settledOf = (p: Promise<void>) => { const s = { done: false }; void p.then(() => { s.done = true; }); return s; };
beforeEach(() => { st.settling = false; st.stuck = false; st.sets = []; vtWait.clear(); });
afterEach(() => { st.settling = false; act(() => applyWorld("ura")); vtWait.clear(); });

describe("EChart inside a world switch", () => {
  it("a chart unmounted before its option is set ends its wait (it never holds the switch)", async () => {
    st.stuck = true; st.settling = true;                  // mounted while a switch settles; no option ever lands
    const r = mount();
    expect(vtWait.size).toBe(1);
    const w = settledOf([...vtWait][0]);
    await new Promise((res) => setTimeout(res, 20));      // the chunk has loaded, the chart exists, no option
    expect(w.done).toBe(false);
    expect(st.sets.length).toBe(0);
    r.unmount();
    await Promise.resolve();
    expect(w.done).toBe(true);
  });
  it("a rebuild during the switch registers a wait that ends when the new theme's option is set", async () => {
    mount();
    await waitFor(() => expect(st.sets.length).toBeGreaterThan(0));
    expect(vtWait.size).toBe(0);                          // the first build: no switch, no wait
    const n = st.sets.length;
    st.settling = true;
    act(() => applyWorld("omote"));
    expect(vtWait.size).toBe(1);
    const w = settledOf([...vtWait][0]);
    await waitFor(() => expect(w.done).toBe(true));
    expect(st.sets.length).toBeGreaterThan(n);            // it ended on the new option, not on its own
  });
  it("a world change outside the settle window (no switch, or busy after the snapshot) registers nothing", async () => {
    mount();
    await waitFor(() => expect(st.sets.length).toBeGreaterThan(0));
    act(() => applyWorld("omote"));
    expect(vtWait.size).toBe(0);
  });
});
