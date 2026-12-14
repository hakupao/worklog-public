import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Dashboard } from "../src/api/types";
import type { Lang } from "../src/prefs/types";
import { StatsPage } from "../src/pages/StatsPage";
import { drawDailyOmote, drawDailyUra, niceRefs } from "../src/pages/stats/daily";
import { aiOf } from "../src/pages/stats/sections";
import { J } from "../src/predict/fixtures";
import { TipHost } from "../src/ui/TipHost";
import { applyWorld } from "../src/world/store";
import { PITCH } from "../src/led/lattice";
import { FULL } from "./pages/dashboard-fixture";
import { V2TestProvider } from "./helpers";
import { rec, type Call } from "./canvas-rec";
import { stServer } from "./st-serve";
import { viewOf } from "./view-canvas";

// 每日费用 (AI 使用效率): the cost scale, aiOf's daily rows, and the sub-section in the page.

describe("niceRefs: up to two 1-2-5 dollar levels at or below the costliest day", () => {
  it.each([
    [0, []], [0.7, []], [Number.NaN, []], [1, [1]], [2, [1, 2]], [73, [20, 50]], [999, [200, 500]], [12_345, [5_000, 10_000]],
  ])("max %s → %j", (max, refs) => { expect(niceRefs(max)).toEqual(refs); });
});

describe("the daily drawers with a given scale", () => {
  const DAYS = [{ date: "2026-11-23", minutes: 73 }, { date: "2026-11-24", minutes: 20 }, { date: "2026-11-25", minutes: 0 }];
  const scale = { max: 73, refs: [{ at: 20, label: "$20" }, { at: 50, label: "$50" }] };
  const lines = (calls: Call[]) => calls.filter((c) => c.op === "fillRect" && c.fill.startsWith("rgba(15,28,46"));

  it("表: bars scaled to the costliest day (not 24h), the two rows labelled with the scale's labels", () => {
    const r = rec();
    drawDailyOmote(r.ctx, DAYS, { w: 300, h: 138 }, (wt) => `${wt} 11px x`, scale);
    const bars = r.calls.filter((c) => c.op === "fillRect" && c.fill === "#0f1c2e");
    // bars from y 120 up over 114px: 73 → 114, 20 → round(20/73 × 114) = 31; no bar for $0
    expect(bars.map((b) => b.args[3])).toEqual([114, 31]);
    const text = r.calls.filter((c) => c.op === "fillText").map((c) => c.args[0]);
    expect(text).toEqual(expect.arrayContaining(["$20", "$50"]));
    expect(text).not.toContain("24h");
    // $50 the darker line, at 120 − round(50/73 × 114)
    expect(lines(r.calls).find((c) => c.fill === "rgba(15,28,46,.35)")!.args[1]).toBe(120 - Math.round((50 / 73) * 114));
  });

  it("表: a label wider than the default margin widens it (the lines stop short of the label)", () => {
    const r = rec();
    // rec measures 6px a character: "$10,000" is 42px, + 4
    drawDailyOmote(r.ctx, DAYS, { w: 300, h: 138 }, (wt) => `${wt} 11px x`, { max: 12_345, refs: [{ at: 5_000, label: "$5,000" }, { at: 10_000, label: "$10,000" }] });
    expect(lines(r.calls).every((c) => c.args[2] === 300 - 46)).toBe(true);
  });

  it("里: max 0 lights nothing and draws no reference row (no division by zero)", () => {
    const r = rec();
    const z = DAYS.map((d) => ({ ...d, minutes: 0 }));
    const g = drawDailyUra(r.ctx, z, { w: 100 * PITCH, h: 46 * PITCH, offX: 0, offY: 0 }, "zh", () => ({ w: 0, h: 8, on: new Uint8Array(0) }), { max: 0, refs: [] });
    expect(r.calls.filter((c) => c.op === "arc").every((c) => c.args.every((v) => Number.isFinite(v as number)))).toBe(true);
    expect(r.calls.filter((c) => c.op === "fill" && c.fill === "#ffe2b8")).toHaveLength(0);
    expect(g.n).toBe(3);
  });

  it("里: one reference row is the bright one", () => {
    const r = rec();
    drawDailyUra(r.ctx, DAYS, { w: 100 * PITCH, h: 46 * PITCH, offX: 0, offY: 0 }, "zh", () => ({ w: 0, h: 8, on: new Uint8Array(0) }), { max: 1.5, refs: [{ at: 1, label: "$1" }] });
    const ref = r.calls.filter((c) => c.op === "fill" && c.fill === "#ffe2b8");
    expect(ref.length).toBeGreaterThan(0);
    expect(new Set(ref.map((c) => c.alpha))).toEqual(new Set([0.55]));
  });
});

describe("aiOf: the daily rows", () => {
  const withDaily = (daily: unknown) => ({ ...FULL, ai: { ...FULL.ai, daily } } as unknown as Dashboard);

  it("valid rows come through (cost, tokens, partial)", () => {
    expect(aiOf(FULL)!.daily).toEqual([
      { date: "2026-09-28", tokens: 1_200_000, cost: 4, partial: false },
      { date: "2026-09-29", tokens: 1_300_000, cost: 5, partial: true },
    ]);
  });

  it("missing (an old server or cache): no rows, the rest of the block as it was", () => {
    const { daily: _gone, ...ai } = FULL.ai;
    const v = aiOf({ ...FULL, ai } as unknown as Dashboard)!;
    expect(v.daily).toEqual([]);
    const { daily: _d, ...rest } = v, { daily: _f, ...full } = aiOf(FULL)!;
    expect(rest).toEqual(full);
    expect(aiOf(withDaily("oops"))!.daily).toEqual([]);
  });

  it("malformed rows are skipped; negatives clamp to 0; tokens missing are 0", () => {
    expect(aiOf(withDaily([
      null, { date: "11/24", cost_usd: 1 }, { date: "2026-11-24", cost_usd: "3" }, { date: "2026-11-24", cost_usd: Number.POSITIVE_INFINITY },
      { date: "2026-11-25", cost_usd: -2, tokens: -5 }, { date: "2026-11-26", cost_usd: 7.5 },
    ]))!.daily).toEqual([
      { date: "2026-11-25", tokens: 0, cost: 0, partial: false },
      { date: "2026-11-26", tokens: 0, cost: 7.5, partial: false },
    ]);
  });
});

describe("StatsPage — AI 使用效率 › 每日费用", () => {
  const ink = (el: Element) => [...el.querySelectorAll(".ink")].map((e) => e.textContent).join("|");
  const page = (lang?: Lang) => {
    window.location.hash = "#/v2/stats";
    return render(<V2TestProvider lang={lang}><TipHost><StatsPage /></TipHost></V2TestProvider>);
  };
  const region = async (name: string) => { const r = await viewOf(name); return r.querySelector(":scope > .sv-b") ?? r; };
  const withAi = (ai: Partial<Dashboard["ai"]>) => stServer({ dash: (from, to) => ({ ...FULL, range: { from, to }, ai: { ...FULL.ai, ...ai } }) });
  const subs = (box: Element) => [...box.querySelectorAll(".st-sub")].map((s) => ink(s));

  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(J("2026-10-02 14:20"))); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); applyWorld("ura"); window.location.hash = ""; });

  it("between the ratios (and the uncollected note) and 按模型: the bars, canvas hidden, the days for screen readers", async () => {
    stServer();
    page();
    const box = await region("AI 使用效率");
    expect(subs(box).slice(0, 2)).toEqual(["每日费用", "按模型（token）"]);
    const cv = box.querySelector("canvas.st-daily")!;
    expect(cv.getAttribute("aria-hidden")).toBe("true");
    expect(cv.previousElementSibling!.classList.contains("st-sub")).toBe(true);
    expect(cv.previousElementSibling!.previousElementSibling!.classList.contains("st-note")).toBe(true);
    expect(box.querySelector("canvas.st-daily + .v2-sr")!.textContent).toBe("2026-09-28 ≈$4.00; 2026-09-29 ≈$5.00 (部分会话未定价)");
  });

  it("absent without ai.daily, with a single day, or with every day at $0; the rest of the block stays", async () => {
    const { daily: _gone, ...noDaily } = FULL.ai;
    const cases: Dashboard["ai"][] = [
      noDaily as Dashboard["ai"],
      { ...FULL.ai, daily: [FULL.ai.daily[0]] },
      { ...FULL.ai, daily: FULL.ai.daily.map((d) => ({ ...d, cost_usd: 0 })) },
    ];
    const s = withAi({});
    for (const ai of cases) {
      s.db.dash = (from, to) => ({ ...FULL, range: { from, to }, ai });
      const v = page();
      const box = await region("AI 使用效率");
      expect(box.querySelector("canvas.st-daily")).toBeNull();
      expect(subs(box)[0]).toBe("按模型（token）");
      expect(ink(box.querySelector(".st-kvl")!)).toBe("子 agent 占比|35%|缓存命中率|90%|每小时费用|≈$3.00/h");
      v.unmount();
    }
  });

  it("a day's tip: date · tokens · ≈cost, and the partial mark and wording on a partly unpriced day", async () => {
    applyWorld("omote");
    const drawn = new Map<HTMLCanvasElement, Call[]>();
    const box0 = HTMLCanvasElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLCanvasElement) {
      return this.classList.contains("st-daily") ? ({ width: 300, height: 138, left: 100, top: 50, right: 400, bottom: 188, x: 100, y: 50 } as DOMRect) : box0.call(this);
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
      if (!this.classList.contains("st-daily")) return null;
      const r = rec(); drawn.set(this, r.calls); return r.ctx;
    } as never);
    withAi({ daily: [{ date: "2026-11-23", tokens: 40_000_000, cost_usd: 30, cost_partial: false }, { date: "2026-11-24", tokens: 88_000_000, cost_usd: 71.44, cost_partial: true }] });
    // 表 hides stats.cost by default: show it
    window.location.hash = "#/v2/stats";
    render(<V2TestProvider prefs={{ omote: { font: "plex", hide: [] } }}><TipHost><StatsPage /></TipHost></V2TestProvider>);
    const cv = (await region("AI 使用效率")).querySelector<HTMLCanvasElement>("canvas.st-daily")!;
    await waitFor(() => expect(drawn.get(cv)?.length).toBeGreaterThan(0));
    const text = drawn.get(cv)!.filter((c) => c.op === "fillText").map((c) => c.args[0]);
    expect(text).toEqual(expect.arrayContaining(["$20", "$50", "11/23", "11/24"]));
    // max $71.44 → 20, 50; "$50" is 18px wide (rec), under the 28px margin: 2 days over 272px
    const tip = () => screen.getByRole("tooltip");
    fireEvent.pointerMove(cv, { clientX: 100 + 136 + 5, clientY: 120 });
    expect(tip().querySelector(".h")!.textContent).toBe("11/24");
    expect(tip().querySelector(".m")!.textContent).toBe("88M token · ≈$71.44*");
    expect(tip().querySelector(".s")!.textContent).toBe("部分会话未定价");
    fireEvent.pointerMove(cv, { clientX: 100 + 5, clientY: 120 });
    expect(tip().querySelector(".m")!.textContent).toBe("40M token · ≈$30.00");
    expect(tip().querySelector(".s")).toBeNull();
    fireEvent.pointerLeave(cv);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
