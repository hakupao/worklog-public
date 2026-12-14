import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "../../src/api/types";
import { Now } from "../../src/m/pages/Now";
import { SessionSheet } from "../../src/m/pages/SessionSheet";
import { TaskSheet } from "../../src/m/pages/TaskSheet";
import { Timeline } from "../../src/m/pages/Timeline";
import { parseMRoute } from "../../src/m/route";
import { J, session, task } from "../../src/predict/fixtures";
import { scenarioInput } from "../../src/predict/scenarios";
import { DAY, dayStart } from "../../src/predict/time";
import { sessionUsage } from "../../src/m/pages/usage";
import { buildSnapshot } from "../../src/predict/snapshot";
import { weekTl } from "../tl-fixtures";
import { V2TestProvider } from "../helpers";
import { gate } from "./gate";
import { json, route } from "./serve";

// The phone's token / cost additions on 时间线, the session sheet, 此刻 and the 案件 sheet (PLAN §4, D7, D8).
const mt = (n: number) => ({ input: n, output: 0, cache_read: 0, cache_write_5m: 0, cache_write_1h: 0, reasoning: 0 });
const tok = (n: number, cost: number | null, o: { sub?: number; partial?: boolean; model?: string } = {}) =>
  ({ by_model: { [o.model ?? "claude-x"]: mt(n) }, subagent: o.sub ? { [o.model ?? "claude-x"]: mt(o.sub) } : {}, cost_usd: cost, cost_partial: o.partial ?? false });
const wrap = (el: React.ReactElement) => <V2TestProvider>{el}</V2TestProvider>;
const WEEK = (daily: unknown) => ({ overview: { minutes: 0, active_days: 0, sessions: 0, tasks_done: 0, tokens: 0, cost_usd: 210.4, cost_partial: false }, ai: { daily } });

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(J("2026-10-02 14:20"))); window.location.hash = "#/m/tl"; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); window.location.hash = ""; });

describe("时间线: the day's usage and each row's share", () => {
  // 10/1 23:00 → 10/2 01:00: an hour on each day, so each day shows half of its 12M / $9.80
  const S = [
    session("x", "2026-10-01 23:00", "2026-10-02 01:00", { task_id: null, summary: "跨日", tokens: tok(12_000_000, 9.8) }),
    session("p", "2026-10-02 09:00", "2026-10-02 10:00", { task_id: null, summary: "部分", machine: "win11", tokens: tok(1_000_000, 2, { partial: true }) }),
    session("u", "2026-10-02 11:00", "2026-10-02 11:30", { task_id: null, summary: "未定价", tokens: tok(500_000, null) }),
    session("n", "2026-10-02 12:00", "2026-10-02 12:30", { task_id: null, summary: "未采集", tokens: null }),
  ];
  const serve = (dash: unknown) => route([
    ["/api/weeks/2026-W40/timeline", weekTl("2026-W40", "2026-09-27", S)],
    ["/api/weeks/", { week: "x", days: [], total_minutes: 0, unassigned: 0, hidden: 0 }],
    ["/api/dashboard", dash],
    ["/api/tasks", [task("T1", "alpha")]],
  ]);
  const t3 = (c: HTMLElement) => [...c.querySelectorAll(".m-row .m-t3")].map((e) => e.textContent);

  it("rows: machine · the day's tokens · cost (partial +; unpriced: tokens only; not collected: machine only)", async () => {
    serve(WEEK([{ date: "2026-10-02", tokens: 88_000_000, cost_usd: 71.44, cost_partial: true }]));
    const { container } = render(wrap(<Timeline route={parseMRoute("#/m/tl")} />));
    await waitFor(() => expect(container.querySelectorAll(".m-row")).toHaveLength(4));
    expect(t3(container)).toEqual(["MAC6M · $4.90", "WIN1M · $2.00+", "MAC500K", "MAC"]);
    await waitFor(() => expect(container.querySelector(".m-day-use")).toHaveTextContent("Token 88M · 费用 $71.44+"));
    // the sheet: the day's share and the whole, as 耗时 does
    fireEvent.click(container.querySelectorAll(".m-row")[0]);
    expect(screen.getByText("当天 $4.90 · 全程 $9.80")).toBeInTheDocument();
    expect(screen.getByText("当天 60 分 · 全程 120 分")).toBeInTheDocument();
  });
  it("a day the dashboard has with nothing used reads --; a missing series or a failed dashboard leaves the line empty (height kept)", async () => {
    serve(WEEK([{ date: "2026-10-02", tokens: 0, cost_usd: 0, cost_partial: false }]));
    const a = render(wrap(<Timeline route={parseMRoute("#/m/tl")} />));
    await waitFor(() => expect(a.container.querySelector(".m-day-use")).toHaveTextContent("Token -- · 费用 --"));
    a.unmount();
    route([["/api/weeks/2026-W40/timeline", weekTl("2026-W40", "2026-09-27", S)], ["/api/dashboard", () => json({ error: "boom" }, 500)], ["/api/tasks", []]]);
    const b = render(wrap(<Timeline route={parseMRoute("#/m/tl")} />));
    await waitFor(() => expect(b.container.querySelectorAll(".m-row")).toHaveLength(4));
    expect(b.container.querySelector(".m-day-use")!.textContent).toBe(" ");
    expect(b.container.querySelector(".m-state")).toBeNull();   // no error state for the optional line
  });
  it("while the week's dashboard loads the line is there but empty; it asks the Sun–Sat week (same key as 此刻 / 统计)", async () => {
    serve(WEEK([{ date: "2026-10-02", tokens: 1_000_000, cost_usd: 1, cost_partial: false }]));
    const open = gate((u) => u.startsWith("/api/dashboard"));
    const { container } = render(wrap(<Timeline route={parseMRoute("#/m/tl")} />));
    await waitFor(() => expect(container.querySelectorAll(".m-row")).toHaveLength(4));
    expect(container.querySelector(".m-day-use")!.textContent).toBe(" ");
    open();
    await waitFor(() => expect(container.querySelector(".m-day-use")).toHaveTextContent("Token 1M · 费用 $1.00"));
    const asked = vi.mocked(globalThis.fetch).mock.calls.map(([u]) => String(u)).filter((u) => u.startsWith("/api/dashboard"));
    expect(asked.every((u) => u === "/api/dashboard?from=2026-09-27&to=2026-10-03")).toBe(true);
  });
  it("turning back across a week edge: no old day's figures while the new week's timeline loads, the new day's once both are in", async () => {
    const OLD = [session("o", "2026-09-27 09:00", "2026-09-27 10:00", { task_id: null, tokens: tok(1_000_000, 1) })];
    const NEW = [session("w", "2026-09-26 09:00", "2026-09-26 10:00", { task_id: null, tokens: tok(2_000_000, 2) })];
    route([
      ["/api/weeks/2026-W40/timeline", weekTl("2026-W40", "2026-09-27", OLD)],
      ["/api/weeks/2026-W39/timeline", weekTl("2026-W39", "2026-09-20", NEW)],
      ["/api/dashboard?from=2026-09-27", WEEK([{ date: "2026-09-27", tokens: 1_000_000, cost_usd: 1, cost_partial: false }])],
      ["/api/dashboard?from=2026-09-20", WEEK([{ date: "2026-09-26", tokens: 2_000_000, cost_usd: 2, cost_partial: false }])],
      ["/api/tasks", []],
    ]);
    const ui = (hash: string) => wrap(<Timeline route={parseMRoute(hash)} />);
    const { container, rerender } = render(ui("#/m/tl/2026-09-27"));
    await waitFor(() => expect(container.querySelector(".m-day-use")).toHaveTextContent("Token 1M · 费用 $1.00"));
    // hold the new week's timeline and dashboard; record when the dashboard has been answered
    const openTl = gate((u) => u.startsWith("/api/weeks/2026-W39/"));
    const openDash = gate((u) => u.startsWith("/api/dashboard?from=2026-09-20"));
    let answered = false;
    const inner = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => { const r = await inner(u, init); if (String(u).startsWith("/api/dashboard?from=2026-09-20")) answered = true; return r; }));
    const use = () => container.querySelector(".m-day-use")!.textContent;
    rerender(ui("#/m/tl/2026-09-26"));
    await waitFor(() => expect(screen.getByText("更新中…")).toBeInTheDocument());
    expect(container.querySelector(".m-day b")).toHaveTextContent("9/26");
    await new Promise((r) => setTimeout(r, 20));
    // both held: the dashboard is the old week's placeholder, which has 9/27 — its figures must not show
    expect(use()).toBe("\u00a0");
    openDash();
    await waitFor(() => expect(answered).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    // the new week's dashboard is in, the timeline still holds 9/27 on screen: neither 9/27's nor 9/26's figures
    expect(use()).toBe("\u00a0");
    openTl();
    await waitFor(() => expect(container.querySelector(".m-day-use")).toHaveTextContent("Token 2M · 费用 $2.00"));
  });
  it("the day line equals the sum of the rows: header from active intervals (the server's rule), rows by dayShare", async () => {
    // 10/1 23:30 → 10/2 01:00 (60 of 90 min on 10/2), plus two sessions inside 10/2
    const S2 = [
      session("x", "2026-10-01 23:30", "2026-10-02 01:00", { task_id: null, tokens: tok(12_000_000, 9) }),
      session("a", "2026-10-02 09:00", "2026-10-02 10:00", { task_id: null, tokens: tok(1_000_000, 1.25) }),
      session("b", "2026-10-02 11:00", "2026-10-02 11:20", { task_id: null, tokens: tok(3_000_000, 0.75) }),
    ];
    const date = "2026-10-02", a0 = dayStart(date), a1 = a0 + DAY;
    const w = (s: Session) => {
      const iv = (s.active_intervals ?? []).map(([x, y]) => [Date.parse(x), Date.parse(y)]);
      const all = iv.reduce((n, [x, y]) => n + (y - x), 0), on = iv.reduce((n, [x, y]) => n + Math.max(0, Math.min(y, a1) - Math.max(x, a0)), 0);
      return on / all;
    };
    const head = { date, tokens: Math.round(S2.reduce((n, s) => n + sessionUsage(s)!.tokens * w(s), 0)), cost_usd: S2.reduce((n, s) => n + sessionUsage(s)!.cost! * w(s), 0), cost_partial: false };
    route([["/api/weeks/2026-W40/timeline", weekTl("2026-W40", "2026-09-27", S2)], ["/api/dashboard", WEEK([head])], ["/api/tasks", []]]);
    const { container } = render(wrap(<Timeline route={parseMRoute("#/m/tl")} />));
    await waitFor(() => expect(container.querySelector(".m-day-use")).toHaveTextContent(/^Token /));
    const [, hk, hc] = /^Token (\S+) · 费用 \$([\d.,]+)$/.exec(container.querySelector(".m-day-use")!.textContent!)!;
    const rows = [...container.querySelectorAll(".m-row .m-t3 .m-sn")].map((e) => /^(\S+) · \$([\d.,]+)$/.exec(e.textContent!)!);
    expect(rows).toHaveLength(3);
    const M = (v: string) => Number(v.replace(/M$/, "")) * 1e6;
    expect(rows.reduce((n, r) => n + Number(r[2]), 0)).toBeCloseTo(Number(hc), 2);   // to the cent
    expect(rows.reduce((n, r) => n + M(r[1]), 0)).toBe(M(hk));
  });
});

describe("SessionSheet: tokens, cost, models", () => {
  const sheet = (s: Session, dayMinutes?: number) => render(wrap(<SessionSheet s={s} title="T" dayMinutes={dayMinutes} onClose={() => {}} />));
  const row = (label: string) => screen.getByText(label, { selector: ".lb" }).parentElement!;
  it("whole session: tokens with the subagent share, cost, models by tokens desc", () => {
    const s = session("s", "2026-10-02 09:00", "2026-10-02 10:00", { tokens: { by_model: { small: mt(250_000), big: mt(750_000) }, subagent: { small: mt(250_000) }, cost_usd: 3.5, cost_partial: true } });
    sheet(s);
    expect(row("Token")).toHaveTextContent("1M · 子 agent 25%");
    expect(row("费用")).toHaveTextContent("$3.50+");
    expect(row("模型")).toHaveTextContent("big, small");
  });
  it("unpriced: a word; never collected: one 未采集 row, no cost / model rows", () => {
    const { unmount } = sheet(session("s", "2026-10-02 09:00", "2026-10-02 10:00", { tokens: tok(10, null) }));
    expect(row("费用")).toHaveTextContent("未定价");
    unmount();
    sheet(session("s", "2026-10-02 09:00", "2026-10-02 10:00", { tokens: null }));
    expect(row("Token")).toHaveTextContent("未采集");
    expect(screen.queryByText("费用", { selector: ".lb" })).toBeNull();
    expect(screen.queryByText("模型", { selector: ".lb" })).toBeNull();
  });
});

describe("此刻: today's tokens / cost, the week's cost, a running session's cost", () => {
  it("shows them from the week dashboard; without ai.daily the line is left out and the page stays", async () => {
    const input = scenarioInput("day");
    const run = buildSnapshot(input, 10).running[0].session.id;
    input.sessions = input.sessions.map((s) => (s.id === run ? { ...s, tokens: tok(1_000, 9.8) } : s));
    const TL = { week: "2026-W40", days: [{ date: "2026-10-02", minutes: 380, wall_minutes: 312, sessions: input.sessions, notes: [] }], total_minutes: 380, unassigned: 0, hidden: 0 };
    const serve = (dash: unknown) => route([
      ["/api/machines/runs", []], ["/api/machines", input.machines], ["/api/dashboard", dash],
      ["/api/weeks/2026-W40/timeline", TL], ["/api/weeks/", { week: "x", days: [], total_minutes: 0, unassigned: 0, hidden: 0 }],
      ["/api/tasks", input.tasks], ["/api/plan-items", input.planItems], ["/api/day-plans/", () => json({ error: "no plan" }, 404)], ["/api/report-downloads", input.downloads],
    ]);
    serve(WEEK([{ date: "2026-10-02", tokens: 41_000_000, cost_usd: 38.1, cost_partial: false }]));
    const { container, unmount } = render(wrap(<Now route={parseMRoute("#/m/now")} />));
    await waitFor(() => expect(container.querySelector(".m-mid")).not.toBeNull());
    expect([...container.querySelectorAll(".m-mid .m-v")].map((e) => e.textContent)).toEqual(["41M", "$38.10"]);
    expect(container.querySelector(".m-spark")).toHaveTextContent("本周 5.2h · $210.40");
    const spin = container.querySelector(".m-spin")!.closest(".m-row")!;
    expect(spin.querySelector(".m-side")).toHaveTextContent("$9.80");
    unmount();
    serve({ overview: {}, ai: {} });
    const b = render(wrap(<Now route={parseMRoute("#/m/now")} />));
    await waitFor(() => expect(b.container.querySelectorAll(".m-spin").length).toBeGreaterThan(0));
    expect(b.container.querySelector(".m-mid")).toBeNull();
    expect(b.container.querySelector(".m-spark")).toHaveTextContent(/^本周 5\.2h$/);
  });
});

describe("案件 sheet: totals over the visible sessions", () => {
  const T = task("T1", "alpha");
  const serve = (sessions: Session[]) => route([["/api/tasks/T1", { task: T, notes: [], total_minutes: 600, auto_deliverables: [], sessions }]]);
  const row = (label: string) => screen.getByText(label, { selector: ".lb" }).parentElement!;
  it("Token and 费用 from sumTokens, hidden sessions left out; each recent row's cost under its minutes", async () => {
    serve([
      session("a", "2026-10-02 09:00", "2026-10-02 10:00", { task_id: "T1", tokens: tok(1_000_000, 10) }),
      session("b", "2026-10-01 09:00", "2026-10-01 10:00", { task_id: "T1", tokens: tok(2_000_000, 20.5, { partial: true }) }),
      session("h", "2026-10-01 11:00", "2026-10-01 12:00", { task_id: "T1", hidden: 1, tokens: tok(9_000_000, 99) }),
      session("n", "2026-09-30 09:00", "2026-09-30 10:00", { task_id: "T1", tokens: null }),
    ]);
    const { container } = render(wrap(<TaskSheet id="T1" onClose={() => {}} />));
    await screen.findByText("Token", { selector: ".lb" });
    expect(row("Token")).toHaveTextContent("3M");
    expect(row("费用")).toHaveTextContent("$30.50+");
    expect([...container.querySelectorAll(".m-sheet .m-row .m-side")].map((e) => e.textContent)).toEqual(["60分$10.00", "60分$20.50+", "60分"]);
  });
  it("nothing collected: no Token / 费用 rows", async () => {
    serve([session("n", "2026-09-30 09:00", "2026-09-30 10:00", { task_id: "T1", tokens: null })]);
    render(wrap(<TaskSheet id="T1" onClose={() => {}} />));
    await screen.findByText("累计", { selector: ".lb" });
    expect(screen.queryByText("Token", { selector: ".lb" })).toBeNull();
    expect(screen.queryByText("费用", { selector: ".lb" })).toBeNull();
  });
});
