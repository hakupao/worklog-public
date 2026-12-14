import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "../../src/api/types";
import { activeIntent } from "../../src/motion/intent";
import { PlanPage } from "../../src/pages/PlanPage";
import { ReportPage } from "../../src/pages/ReportPage";
import { StatsPage } from "../../src/pages/StatsPage";
import { TasksPage } from "../../src/pages/TasksPage";
import { TimelinePage } from "../../src/pages/TimelinePage";
import { J, machine, session, task } from "../../src/predict/fixtures";
import { applyWorld } from "../../src/world/store";
import { V2TestProvider } from "../helpers";
import { plServer } from "../pl-serve";
import { preview, rpServer } from "../rp-serve";
import { stServer } from "../st-serve";
import { weekTl } from "../tl-fixtures";

// §8: every in-page trigger sets a swap intent (‹ = −1, › = +1, the rest 0) before it changes the address; a drawer
// opening or closing sets none. The fetching source stays at 0 here (motion/testing), so an intent that is not armed
// lives until its cap: that is what tells the client-only triggers (arm() at once) from the fetching ones.
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
const W40: Session[] = [
  session("a1", "2026-10-01 10:00", "2026-10-01 11:00", { task_id: "A", cwd: "/w/a" }),
  session("u1", "2026-10-01 13:00", "2026-10-01 13:30", { cwd: "/w/b" }),
  session("h1", "2026-10-02 09:00", "2026-10-02 09:30", { task_id: "A", hidden: 1 }),
];
function tlServer() {
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    const url = String(u);
    if (url.startsWith("/api/machines")) return json([machine("macmini", "2026-10-02 14:12")]);
    if (url.startsWith("/api/weeks/2026-W40/timeline")) return json(weekTl("2026-W40", "2026-09-27", W40, [], url.includes("include_hidden=1")));
    if (url.startsWith("/api/weeks/")) return json(weekTl("2026-W41", "2026-10-04", []));
    if (url.startsWith("/api/tasks")) return json([task("A", "alpha 改修"), task("B", "beta 調査", "hold")]);
    if (url.startsWith("/api/sessions?unlinked=1")) return json([W40[1]]);
    return json({});
  }));
}
const mount = (hash: string, el: React.ReactNode) => { window.location.hash = hash; return render(<V2TestProvider>{el}</V2TestProvider>); };
const timeline = async () => {
  tlServer();
  const r = mount("#/v2/timeline/2026-W40?day=2026-10-01", <TimelinePage />);
  await waitFor(() => expect(r.container.querySelector('.srow[data-id="a1"]')).not.toBeNull());
  return r;
};
const tasks = async () => {
  tlServer();
  const r = mount("#/v2/tasks", <TasksPage />);
  await waitFor(() => expect(r.container.querySelector(".trow[data-id]")).not.toBeNull());
  return r;
};
const keyNamed = (c: Element, text: string) => [...c.querySelectorAll<HTMLElement>(".key")].find((k) => k.textContent?.includes(text))!;

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(J("2026-10-02 14:20"))); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); applyWorld("ura"); window.location.hash = ""; });

describe("swap intents at the in-page triggers (§8)", () => {
  it.each([
    ["timeline ›", 1, async () => { await timeline(); fireEvent.click(screen.getByRole("button", { name: "下一周" })); }],
    ["timeline ‹", -1, async () => { await timeline(); fireEvent.click(screen.getByRole("button", { name: "上一周" })); }],
    ["timeline 本周 (from a past week)", 1, async () => {
      tlServer();
      mount("#/v2/timeline/2026-W38", <TimelinePage />);
      fireEvent.click(await screen.findByRole("button", { name: "本周" }));
    }],
    ["timeline 图上选日", 0, async () => { const { container } = await timeline(); fireEvent.click(container.querySelector('.band[data-day="2026-10-01"]')!); }],
    ["timeline 未关联", 0, async () => { const { container } = await timeline(); fireEvent.click(container.querySelector(".key.warn")!); }],
    ["timeline 已隐藏", 0, async () => { const { container } = await timeline(); fireEvent.click(keyNamed(container, "已隐藏")); }],
    ["timeline 清除目录", 0, async () => {
      tlServer();
      const { container } = mount("#/v2/timeline/2026-W40?dir=%2Fw%2Fa", <TimelinePage />);
      await waitFor(() => expect(container.querySelector(".key.on[title]")).not.toBeNull());
      fireEvent.click(container.querySelector(".key.on[title]")!);
    }],
    ["tasks status", 0, async () => { const { container } = await tasks(); fireEvent.click(keyNamed(container, "保留")); }],
    ["tasks 全部", 0, async () => { const { container } = await tasks(); fireEvent.click(keyNamed(container, "全部")); }],
    ["report tab", 0, async () => {
      rpServer({ previews: { "2026-W40/weekly": preview("2026-W40") } });
      const { container } = mount("#/v2/report", <ReportPage />);
      await waitFor(() => expect(container.querySelectorAll(".rp-tabs button").length).toBeGreaterThan(1));
      fireEvent.click(container.querySelectorAll(".rp-tabs button")[1]);
    }],
    ["report ‹", -1, async () => {
      rpServer({ previews: { "2026-W40/weekly": preview("2026-W40") } });
      mount("#/v2/report", <ReportPage />);
      fireEvent.click(screen.getAllByRole("button", { name: "上一周" })[0]);
    }],
    ["report → 编排页", 0, async () => {
      rpServer({ previews: { "2026-W40/weekly": preview("2026-W40") } });
      const { container } = mount("#/v2/report", <ReportPage />);
      // the link's own navigation is jsdom's, queued past this test: keep it from landing in the next one
      window.addEventListener("click", (e) => e.preventDefault(), { once: true });
      fireEvent.click(container.querySelector("a.cmp-open")!);
    }],
    ["plan ›", 1, async () => { plServer(); mount("#/v2/plan", <PlanPage />); fireEvent.click(screen.getByRole("button", { name: "后一天" })); }],
    ["plan ‹", -1, async () => { plServer(); mount("#/v2/plan", <PlanPage />); fireEvent.click(screen.getByRole("button", { name: "前一天" })); }],
    ["plan 回到今天 (from an earlier day)", 1, async () => {
      plServer(); mount("#/v2/plan/2026-10-01", <PlanPage />);
      fireEvent.click(await screen.findByRole("button", { name: "回到今天" }));
    }],
    ["stats range", 0, async () => {
      stServer(); mount("#/v2/stats", <StatsPage />);
      fireEvent.click(within(screen.getByRole("group", { name: "统计区间" })).getAllByRole("button")[4]);
    }],
    ["stats ‹ (further into the past)", -1, async () => { stServer(); mount("#/v2/stats", <StatsPage />); fireEvent.click(screen.getByRole("button", { name: "上一段" })); }],
    ["stats › (back toward today)", 1, async () => { stServer(); mount("#/v2/stats?back=2", <StatsPage />); fireEvent.click(screen.getByRole("button", { name: "下一段" })); }],
  ])("%s sets a swap intent with direction %i", async (_n, dir, act) => {
    await act();
    expect(activeIntent()?.dir).toBe(dir);
  });

  it("opening and closing a drawer sets no intent", async () => {
    const { container } = await timeline();
    fireEvent.click(container.querySelector('.srow[data-id="a1"]')!);
    await waitFor(() => expect(window.location.hash).toContain("s=a1"));
    expect(activeIntent()).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(window.location.hash).not.toContain("s=a1"));
    expect(activeIntent()).toBeNull();
  });

  describe("lifetime", () => {
    const fake = () => vi.useFakeTimers({ toFake: ["Date", "requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"] });
    it("a client-only trigger (tasks status) is armed at once: over by 900ms + a frame, not at the 3000ms cap", async () => {
      const { container } = await tasks();
      fake();
      fireEvent.click(keyNamed(container, "保留"));
      expect(activeIntent()).not.toBeNull();
      await vi.advanceTimersByTimeAsync(960);
      expect(activeIntent()).toBeNull();
    });
    it("a fetching trigger (timeline ›) is not armed by the click: it waits to see its fetch (here: the cap)", async () => {
      await timeline();
      fake();
      fireEvent.click(screen.getByRole("button", { name: "下一周" }));
      await vi.advanceTimersByTimeAsync(960);
      expect(activeIntent()).not.toBeNull();
      await vi.advanceTimersByTimeAsync(2100);
      expect(activeIntent()).toBeNull();
    });
  });
});
