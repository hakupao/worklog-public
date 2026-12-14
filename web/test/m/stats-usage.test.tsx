import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Stats } from "../../src/m/pages/Stats";
import { parseMRoute } from "../../src/m/route";
import { J } from "../../src/predict/fixtures";
import { V2TestProvider } from "../helpers";

// 统计's 每天 block and AI sections on a dashboard that has them (Stats.test.tsx covers one without ai: none of this shows).
const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } });
const day = (date: string, tokens: number, cost: number, partial = false) => ({ date, tokens, cost_usd: cost, cost_partial: partial });
// figures exact in compact form, so the rendered rows can be summed: 1M + 2M = 3M, $10.00 + $20.50 = $30.50
const DAILY = [day("2026-09-27", 0, 0), day("2026-09-28", 1_000_000, 10), day("2026-09-29", 2_000_000, 20.5, true), day("2026-09-30", 0, 0),
  day("2026-10-01", 0, 0), day("2026-10-02", 0, 0), day("2026-10-03", 0, 0)];
const AI = {
  daily: DAILY,
  by_model: [{ model: "claude-small", input: 0, output: 0, cache_read: 0, cache_write: 0, total: 1_000_000 }, { model: "claude-big", input: 0, output: 0, cache_read: 0, cache_write: 0, total: 2_000_000 }],
  by_machine: [{ machine: "macmini", sessions: 4, minutes: 300, cost_usd: 30.5, cost_partial: true }],
  by_agent: [{ agent: "codex", sessions: 4, minutes: 300, cost_usd: null, cost_partial: false }],
  top_sessions: [{ id: "s1", summary: "高い調査", cost_usd: 20.5, tokens: 2_000_000, started_at: J("2026-09-29 10:00") }],
};
let dash: Record<string, unknown>;
function serve() {
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    const url = String(u);
    if (url.startsWith("/api/dashboard")) return json(dash);
    const w = /\/api\/weeks\/(\d{4}-W\d{2})\/timeline/.exec(url);
    if (w) return json({ week: w[1], days: w[1] === "2026-W40" ? [{ date: "2026-09-28", minutes: 300, wall_minutes: 240, sessions: [], notes: [] }, { date: "2026-09-29", minutes: 200, wall_minutes: 120, sessions: [], notes: [] }] : [], total_minutes: 0, unassigned: 0, hidden: 0 });
    return json({});
  }));
}
const ui = (hash: string) => <V2TestProvider><Stats route={parseMRoute(hash)} /></V2TestProvider>;
const lit = (col: Element) => [...col.querySelectorAll("circle")].filter((c) => !c.hasAttribute("opacity")).length / 3;   // lit rows (3 dots wide)
const parseM = (s: string) => (s === "--" ? 0 : Number(s.replace(/M$/, "")));
const parseUsd = (s: string) => (s === "--" ? 0 : Number(s.replace(/[$,+]/g, "")));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(J("2026-10-02 14:20")));
  dash = { overview: { minutes: 500, active_days: 2, sessions: 4, tasks_done: 0, tokens: 3_000_000, cost_usd: 30.5, cost_partial: true },
    time: { by_project: [], by_requester: [], weekly: [], unlinked_note_minutes: 0, unlinked_minutes: 0, by_task: [] }, ai: AI,
    requesters: [{ requester: "営業部", minutes: 300, tokens: 3_000_000, cost_usd: 30.5, cost_partial: true }] };
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("统计 每天 (phone, ai.daily)", () => {
  it("lists every day up to today, ascending, linking to its timeline; no usage reads --; the rows add up to the figures above", async () => {
    serve();
    const { container } = render(ui("#/m/stats"));
    await waitFor(() => expect(container.querySelectorAll(".m-dl")).toHaveLength(6));   // 9/27 … 10/2, not 10/3 (after today)
    const rows = [...container.querySelectorAll<HTMLAnchorElement>("a.m-dl")];
    expect(rows.map((r) => r.getAttribute("href"))).toEqual(["2026-09-27", "2026-09-28", "2026-09-29", "2026-09-30", "2026-10-01", "2026-10-02"].map((d) => `#/m/tl/${d}`));
    const cells = rows.map((r) => [...r.querySelectorAll(".m-num")].map((c) => c.textContent!.trim()));
    expect(cells[0]).toEqual(["9/27 周日", "0.0h", "--", "--"]);
    expect(cells[1]).toEqual(["9/28 周一", "4.0h", "1M", "$10.00"]);
    expect(cells[2]).toEqual(["9/29 周二", "2.0h", "2M", "$20.50+"]);
    // Σ rows = the figures above (hours: the timeline's wall minutes; tokens / cost: overview), within rounding
    const mid = [...container.querySelectorAll(".m-mid .m-v")].map((e) => e.textContent!);
    expect(mid).toEqual(["3M", "$30.50+"]);
    expect(Math.abs(cells.reduce((s, c) => s + parseM(c[2]), 0) - parseM(mid[0]))).toBeLessThanOrEqual(0.1 * cells.length);
    expect(Math.abs(cells.reduce((s, c) => s + parseUsd(c[3]), 0) - parseUsd(mid[1]))).toBeLessThanOrEqual(0.01 * cells.length);
    expect(screen.getByRole("img", { name: "6.0h" })).toBeInTheDocument();
    expect(cells.reduce((s, c) => s + Number(c[1].replace("h", "")), 0)).toBeCloseTo(6, 5);
  });
  it("the metric switch redraws the columns; the pick line gives the day's three figures; the choice survives a range change", async () => {
    serve();
    const { container, rerender } = render(ui("#/m/stats"));
    await waitFor(() => expect(container.querySelectorAll(".m-cols > button")).toHaveLength(7));
    const cols = () => [...container.querySelectorAll(".m-cols > button")];
    expect(cols().map(lit)).toEqual([0, 10, 5, 0, 0, 0, 0]);            // 工时 (default): 240 / 120 min
    expect(screen.getByRole("button", { name: "工时" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Token" }));
    expect(cols().map(lit)).toEqual([0, 5, 10, 0, 0, 0, 0]);            // 1M / 2M
    fireEvent.click(screen.getByRole("button", { name: "费用" }));
    expect(cols().map(lit)).toEqual([0, 5, 10, 0, 0, 0, 0]);            // $10 / $20.50
    fireEvent.click(cols()[2]);
    expect(container.querySelector(".m-pick")!.textContent).toBe("9/29 · 2.0h · 2M · $20.50+");
    fireEvent.click(cols()[0]);
    expect(container.querySelector(".m-pick")!.textContent).toBe("9/27 · 0.0h · -- · --");
    rerender(ui("#/m/stats?range=month"));
    await waitFor(() => expect(cols()).toHaveLength(31));
    expect(screen.getByRole("button", { name: "费用" })).toHaveAttribute("aria-pressed", "true");
  });
  it("shows the four AI sections; each one goes when its part is missing; 今天 has no 每天 block", async () => {
    serve();
    const { unmount } = render(ui("#/m/stats"));
    await screen.findByText("按模型");
    const rk = (cap: string) => screen.getByText(cap).closest(".m-cap")!.nextElementSibling!;
    expect([...rk("按模型").querySelectorAll(".m-rk")].map((r) => r.textContent)).toEqual(["claude-big2M", "claude-small1M"]);
    expect(rk("按机器").textContent).toBe("MAC4 个 · 5.0h · $30.50+");
    expect(rk("按 agent").textContent).toBe("Codex4 个 · 5.0h · --");
    expect(rk("按依頼元").textContent).toBe("営業部5.0h · $30.50+");
    const top = rk("最贵的 session").querySelector("a.m-row")!;
    expect(top.getAttribute("href")).toBe("#/m/tl/2026-09-29");
    expect(top.textContent).toContain("高い調査");
    expect(top.querySelector(".m-side")!.textContent).toBe("2M$20.50");
    unmount();

    dash = { ...dash, ai: { daily: "broken" }, requesters: undefined };
    const t = render(ui("#/m/stats?range=today"));
    await screen.findByRole("img", { name: "0.0h" });
    for (const cap of ["按模型", "按机器", "按 agent", "按依頼元", "最贵的 session"]) expect(screen.queryByText(cap)).toBeNull();
    expect(t.container.querySelector(".m-dls")).toBeNull();
    expect(t.container.querySelector(".m-cols")).toBeNull();
  });
  it("no ai.daily (old server): hours only — no switch, the list's tokens / cost read --", async () => {
    dash = { ...dash, ai: {} };
    serve();
    const { container } = render(ui("#/m/stats"));
    await waitFor(() => expect(container.querySelectorAll(".m-dl")).toHaveLength(6));
    expect(screen.queryByRole("group", { name: "柱图指标" })).toBeNull();
    expect([...container.querySelectorAll(".m-dl")[1].querySelectorAll(".m-num")].map((c) => c.textContent!.trim())).toEqual(["9/28 周一", "4.0h", "--", "--"]);
  });
});
