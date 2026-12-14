import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// N6 item 5, reverted (lead's ruling on finding B): R1 §9「已完成展开」 is carried by the rows' own boards. On 表 the
// closed rows' ink boards and strip canvases each make their short entrance (swapIn, 4px rise) when the list opens, as
// 里's LED boards do; a row-level swapIn on top would make every row enter twice. Pinned: opening 已关闭 on 表 calls
// swapIn on no .ttrow, and the boards inside each row still get theirs. swapIn is a spy here (the real one returns
// under reduced() and in jsdom, so "not called" could not be told apart from "called and did nothing").
const sw = vi.hoisted(() => ({ swapIn: vi.fn() }));
vi.mock("../../src/motion/swap", () => ({ swapIn: sw.swapIn }));

import { J, planItem } from "../../src/predict/fixtures";
import { PlanPage } from "../../src/pages/PlanPage";
import { applyWorld } from "../../src/world/store";
import { V2TestProvider } from "../helpers";
import { plServer } from "../pl-serve";

beforeEach(() => {
  sw.swapIn.mockClear();
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(J("2026-10-02 14:20")));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); applyWorld("ura"); window.location.hash = ""; });

const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

describe("计划 · 已关闭 rows enter once (N6 item 5 reverted: the boards carry the entrance)", () => {
  it("表: no swapIn on the rows themselves; every row's boards still get theirs, in 表's rise", async () => {
    applyWorld("omote");
    const srv = plServer();
    srv.db.closed.push(planItem({ id: "P8", horizon: "week", text: "放弃的", status: "dropped" }));
    window.location.hash = "#/v2/plan";
    const { container } = render(<V2TestProvider><PlanPage /></V2TestProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "查看已完成 / 已放弃 2" }));
    await waitFor(() => expect(container.querySelectorAll(".closed .ttrow")).toHaveLength(2));
    const rows = [...container.querySelectorAll(".closed .ttrow")];
    const inside = (row: Element) => sw.swapIn.mock.calls.filter(([el]) => el !== row && row.contains(el as Element));
    await waitFor(() => { for (const row of rows) expect(inside(row).length).toBeGreaterThan(0); });
    await frames();
    expect(sw.swapIn.mock.calls.filter(([el]) => (el as Element).matches(".ttrow"))).toHaveLength(0);
    for (const row of rows) for (const [, world] of inside(row)) expect(world).toBe("omote");
    for (const row of rows) expect(inside(row).some(([el]) => (el as Element).classList.contains("ink"))).toBe(true);   // its ink boards'
  });
});
