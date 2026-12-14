import { describe, expect, it } from "vitest";
import { costText, dailyOf, dayShare, groupRows, hasUsage, modelRows, overviewCost, requesterCostRows, sessionUsage, topSessionRows } from "../../src/m/pages/usage";
import { session } from "../../src/predict/fixtures";

const mt = (n: number) => ({ input: n, output: 0, cache_read: 0, cache_write_5m: 0, cache_write_1h: 0, reasoning: 0 });

describe("usage.ts shape guards (PLAN D6)", () => {
  it.each([undefined, null, {}, { ai: null }, { ai: {} }, { ai: [] }, { ai: { daily: "x", by_model: {}, by_machine: 1, by_agent: null, top_sessions: {} } }, { requesters: "x" }])(
    "a missing or odd-shaped part is null / [] and never throws (%j)", (d) => {
      expect(dailyOf(d)).toBeNull();
      expect(modelRows(d)).toEqual([]);
      expect(groupRows(d, "by_machine")).toEqual([]);
      expect(groupRows(d, "by_agent")).toEqual([]);
      expect(requesterCostRows(d)).toEqual([]);
      expect(topSessionRows(d)).toEqual([]);
      expect(overviewCost(d)).toBeNull();
    });
  it("ai.daily: keyed by date, bad rows skipped, partial kept", () => {
    const m = dailyOf({ ai: { daily: [
      { date: "2026-11-24", tokens: 88_000_000, cost_usd: 71.44, cost_partial: true },
      { date: "2026-11-23", tokens: 0, cost_usd: 0, cost_partial: false },
      { date: "11/25", tokens: 1, cost_usd: 1 }, { date: "2026-11-26", tokens: "1", cost_usd: 1 }, null, 7,
    ] } })!;
    expect([...m.keys()]).toEqual(["2026-11-24", "2026-11-23"]);
    expect(m.get("2026-11-24")).toEqual({ tokens: 88_000_000, cost: 71.44, partial: true });
    expect(hasUsage(m.get("2026-11-23"))).toBe(false);   // a day with nothing used reads --
    expect(hasUsage(m.get("2026-11-24"))).toBe(true);
    expect(hasUsage(undefined)).toBe(false);
    expect(dailyOf({ ai: { daily: [] } })).toEqual(new Map());
  });
  it("by_model by total desc (zero rows out); by_machine / by_agent by minutes desc, cost null when unpriced", () => {
    const d = { ai: {
      by_model: [{ model: "a", total: 5 }, { model: "b", total: 9 }, { model: "z", total: 0 }, { model: 3, total: 1 }],
      by_machine: [{ machine: "win11", sessions: 2, minutes: 30, cost_usd: null, cost_partial: false }, { machine: "macmini", sessions: 5, minutes: 90, cost_usd: 9.5, cost_partial: true }, { machine: "x", minutes: 1 }],
      by_agent: [{ agent: "codex", sessions: 1, minutes: 10, cost_usd: 1, cost_partial: false }],
    } };
    expect(modelRows(d)).toEqual([{ model: "b", total: 9 }, { model: "a", total: 5 }]);
    expect(groupRows(d, "by_machine")).toEqual([
      { key: "macmini", sessions: 5, minutes: 90, cost: { usd: 9.5, partial: true } },
      { key: "win11", sessions: 2, minutes: 30, cost: null },
    ]);
    expect(groupRows(d, "by_agent")).toEqual([{ key: "codex", sessions: 1, minutes: 10, cost: { usd: 1, partial: false } }]);
  });
  it("requesters and top sessions: bad rows skipped, top sessions cut to n", () => {
    expect(requesterCostRows({ requesters: [{ requester: "営業", minutes: 60, cost_usd: 2, cost_partial: true }, { requester: "x" }] }))
      .toEqual([{ requester: "営業", minutes: 60, cost: { usd: 2, partial: true } }]);
    const rows = Array.from({ length: 7 }, (_, i) => ({ id: `s${i}`, summary: `x${i}`, cost_usd: 10 - i, tokens: 100, started_at: "2026-11-24T01:00:00Z" }));
    expect(topSessionRows({ ai: { top_sessions: [{ id: "bad", cost_usd: 1, started_at: "nope" }, ...rows] } }, 5).map((r) => r.id)).toEqual(["s0", "s1", "s2", "s3", "s4"]);
  });
  it("overview cost and its text", () => {
    expect(overviewCost({ overview: { cost_usd: 210.4, cost_partial: true } })).toEqual({ usd: 210.4, partial: true });
    expect(costText({ usd: 71.44, partial: true }, "zh")).toBe("$71.44+");
    expect(costText({ usd: 12345.67, partial: false }, "en")).toBe("$12,345.67");
    expect(costText(null, "zh")).toBe("--");
  });
});

describe("sessionUsage", () => {
  it("sums the session's model tokens, its subagent part and models by tokens desc", () => {
    const s = session("s", "2026-11-24 10:00", "2026-11-24 11:00", { tokens: { by_model: { small: mt(10), big: mt(90), none: mt(0) }, subagent: { small: mt(10) }, cost_usd: 2.5, cost_partial: false } });
    expect(sessionUsage(s)).toEqual({ tokens: 100, subagent: 10, cost: 2.5, partial: false, models: ["big", "small"] });
  });
  it("tokens: null (never collected) is null; cost_usd: null with tokens is partial; a half-shaped model row counts 0, not NaN", () => {
    expect(sessionUsage(session("s", "2026-11-24 10:00", "2026-11-24 11:00", { tokens: null }))).toBeNull();
    expect(sessionUsage({ tokens: "x" as never })).toBeNull();
    const u = sessionUsage({ tokens: { by_model: { a: mt(5), b: { input: 3 } as never, c: null as never }, subagent: {}, cost_usd: null, cost_partial: false } })!;
    expect(u).toEqual({ tokens: 8, subagent: 0, cost: null, partial: true, models: ["a", "b"] });
  });
});

describe("dayShare (PLAN D7)", () => {
  it("a cross-midnight session: its value × minutes_on_day / minutes_effective", () => {
    expect(dayShare(9, { minutes_on_day: 60, minutes_effective: 90 })).toBe(6);
    expect(dayShare(9, { minutes_on_day: 30, minutes_effective: 90 })).toBe(3);   // the two days add up to the whole
  });
  it("not split (no minutes_on_day) or zero minutes: the whole value", () => {
    expect(dayShare(9, { minutes_effective: 90 })).toBe(9);
    expect(dayShare(9, { minutes_on_day: 0, minutes_effective: 0 })).toBe(9);
  });
  it("null stays null (cost_usd: null, or tokens never collected)", () => {
    expect(dayShare(null, { minutes_on_day: 60, minutes_effective: 90 })).toBeNull();
  });
});
