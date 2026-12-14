import { describe, expect, it } from "vitest";
import { aiStats, overview } from "../src/dashboard/stats";
import { datesIn } from "../src/dashboard/range";
import { counts, input, sess, tokens } from "./dashboard-fixtures";

const W40 = { from: "2026-09-28", to: "2026-10-04" };
const TUE = { from: "2026-09-29", to: "2026-09-29" };
const WED = { from: "2026-09-30", to: "2026-09-30" };
const row = (d: string, tokens = 0, cost_usd = 0, cost_partial = false) => ({ date: d, tokens, cost_usd, cost_partial });
const tok = (n: number, cost: number | null, over = {}) => tokens({ by_model: { opus: counts({ input: n }) }, cost_usd: cost, ...over });

// Tue 23:30 JST -> Wed 02:30 JST: 30 of 180 minutes on Tuesday, 150 on Wednesday.
const night = (over = {}) => sess("night", "2026-09-29T14:30:00Z", {
  minutes: 180, active_intervals: [["2026-09-29T14:30:00Z", "2026-09-29T17:30:00Z"]], tokens: tok(1800, 12), ...over,
});

describe("aiStats.daily", () => {
  it("puts a one-day session on its day and gives every other day of the range a zero row", () => {
    const a = aiStats(input({ sessions: [sess("a", "2026-09-30T01:00:00Z", { tokens: tok(1000, 5) })] }), W40);
    expect(a.daily).toHaveLength(datesIn(W40).length);
    expect(a.daily.map((d) => d.date)).toEqual(datesIn(W40));
    expect(a.daily.find((d) => d.date === "2026-09-30")).toEqual(row("2026-09-30", 1000, 5));
    expect(a.daily.filter((d) => d.date !== "2026-09-30").every((d) => d.tokens === 0 && d.cost_usd === 0 && !d.cost_partial)).toBe(true);
  });

  it("splits a session that crossed midnight by minutes; a one-day range gets only its share", () => {
    const i = input({ sessions: [night()] });
    const a = aiStats(i, W40);
    expect(a.daily.filter((d) => d.tokens > 0)).toEqual([row("2026-09-29", 300, 2), row("2026-09-30", 1500, 10)]);
    expect(aiStats(i, TUE).daily).toEqual([row("2026-09-29", 300, 2)]);
    expect(aiStats(i, WED).daily).toEqual([row("2026-09-30", 1500, 10)]);
  });

  it("marks partial only on the days an uncollected session has minutes", () => {
    const a = aiStats(input({ sessions: [night({ tokens: null })] }), W40);
    expect(a.daily.filter((d) => d.cost_partial).map((d) => d.date)).toEqual(["2026-09-29", "2026-09-30"]);
    expect(a.daily.every((d) => d.tokens === 0 && d.cost_usd === 0)).toBe(true);
    const one = aiStats(input({ sessions: [sess("u", "2026-10-01T01:00:00Z", { tokens: null })] }), W40);
    expect(one.daily.filter((d) => d.cost_partial).map((d) => d.date)).toEqual(["2026-10-01"]);
  });

  it("counts the tokens of an unpriced session, adds no cost, and marks the day partial", () => {
    const a = aiStats(input({ sessions: [sess("p", "2026-09-30T01:00:00Z", { tokens: tok(700, null, { cost_partial: true }) })] }), WED);
    expect(a.daily).toEqual([row("2026-09-30", 700, 0, true)]);
  });

  it("marks a day partial when a priced session is itself partial", () => {
    const a = aiStats(input({ sessions: [sess("p", "2026-09-30T01:00:00Z", { tokens: tok(700, 3, { cost_partial: true }) })] }), WED);
    expect(a.daily).toEqual([row("2026-09-30", 700, 3, true)]);
  });

  it("ignores hidden sessions", () => {
    const a = aiStats(input({ sessions: [sess("h", "2026-09-30T01:00:00Z", { hidden: true, tokens: tok(999, 9) })] }), WED);
    expect(a.daily).toEqual([row("2026-09-30")]);
  });

  it("gives a zero-minute session wholly to its start day", () => {
    const z = sess("z", "2026-09-29T14:30:00Z", { minutes: 0, active_intervals: [["2026-09-29T14:30:00Z", "2026-09-29T14:30:00Z"]], tokens: tok(400, 1.5) });
    const i = input({ sessions: [z] });
    expect(aiStats(i, W40).daily.filter((d) => d.tokens > 0)).toEqual([row("2026-09-29", 400, 1.5)]);
    expect(aiStats(i, WED).daily).toEqual([row("2026-09-30")]);
  });

  it("adds up to overview() on a mixed fixture, and agrees on partial", () => {
    const i = input({ sessions: [
      night(),
      night({ id: "n2", tokens: tok(1001, 3.33337) }),
      sess("a", "2026-09-30T01:00:00Z", { minutes: 77, tokens: tok(333, 1.11113) }),
      sess("b", "2026-10-01T01:00:00Z", { tokens: tok(555, null, { cost_partial: true }) }),
      sess("c", "2026-10-02T01:00:00Z", { tokens: null }),
      sess("h", "2026-10-02T03:00:00Z", { hidden: true, tokens: tok(9999, 99) }),
      sess("z", "2026-10-03T01:00:00Z", { minutes: 0, active_intervals: [["2026-10-03T01:00:00Z", "2026-10-03T01:00:00Z"]], tokens: tok(41, 0.4) }),
    ] });
    for (const r of [W40, TUE, WED, { from: "2026-09-29", to: "2026-10-01" }]) {
      const a = aiStats(i, r), o = overview(i, r), days = a.daily.length;
      expect(Math.abs(a.daily.reduce((n, d) => n + d.tokens, 0) - o.tokens)).toBeLessThanOrEqual(days);
      expect(Math.abs(a.daily.reduce((n, d) => n + d.cost_usd, 0) - o.cost_usd)).toBeLessThanOrEqual(days * 0.0001 + 1e-9);
      expect(a.daily.some((d) => d.cost_partial)).toBe(o.cost_partial);
    }
  });

  it("each daily row equals overview() of that single day", () => {
    const i = input({ sessions: [
      night(),
      sess("a", "2026-09-30T01:00:00Z", { minutes: 77, tokens: tok(333, 1.11113) }),
      sess("u", "2026-10-01T01:00:00Z", { tokens: tok(555, null) }),
      sess("p", "2026-10-02T01:00:00Z", { tokens: tok(222, 2, { cost_partial: true }) }),
      sess("c", "2026-10-03T01:00:00Z", { tokens: null }),
      sess("h", "2026-10-03T03:00:00Z", { hidden: true, tokens: tok(9999, 99) }),
      sess("z", "2026-10-04T01:00:00Z", { minutes: 0, active_intervals: [["2026-10-04T01:00:00Z", "2026-10-04T01:00:00Z"]], tokens: tok(41, 0.4) }),
    ] });
    for (const d of aiStats(i, W40).daily) {
      const o = overview(i, { from: d.date, to: d.date });
      expect(d.tokens, d.date).toBe(o.tokens);
      expect(d.cost_usd, d.date).toBeCloseTo(o.cost_usd, 4);
      expect(d.cost_partial, d.date).toBe(o.cost_partial);
    }
  });
});

describe("aiStats.by_machine", () => {
  const i = input({ sessions: [
    sess("a", "2026-09-30T01:00:00Z", { machine: "macmini", minutes: 120, tokens: tok(100, 6) }),
    sess("b", "2026-09-30T05:00:00Z", { machine: "win11", minutes: 60, tokens: tok(100, null, { cost_partial: true }) }),
    sess("c", "2026-10-01T01:00:00Z", { machine: "macmini", minutes: 30 }),
    sess("d", "2026-10-01T05:00:00Z", { machine: "win11", minutes: 45, tokens: tok(100, 2) }),
  ] });
  const a = aiStats(i, W40);

  it("splits sessions, minutes and cost by machine like by_agent does by agent", () => {
    expect(a.by_machine).toEqual([
      { machine: "macmini", sessions: 2, minutes: 150, cost_usd: 6, cost_partial: false },
      { machine: "win11", sessions: 2, minutes: 105, cost_usd: 2, cost_partial: true },
    ]);
  });
  it("sums to the same totals as by_agent", () => {
    const sum = <T extends { sessions: number; minutes: number; cost_usd: number | null }>(rows: T[]) =>
      [rows.reduce((n, r) => n + r.sessions, 0), rows.reduce((n, r) => n + r.minutes, 0), rows.reduce((n, r) => n + (r.cost_usd ?? 0), 0)];
    expect(sum(a.by_machine)).toEqual(sum(a.by_agent));
    expect(sum(a.by_machine)).toEqual([4, 255, 8]);
  });
  it("gives a machine with nothing priced a null cost", () => {
    const j = input({ sessions: [sess("x", "2026-09-30T01:00:00Z", { machine: "dev", tokens: null })] });
    expect(aiStats(j, W40).by_machine).toEqual([{ machine: "dev", sessions: 1, minutes: 60, cost_usd: null, cost_partial: false }]);
  });
});
