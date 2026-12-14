// web/test/m/anim-day.test.tsx — MD (设计 §6.2–6.3): a day / range change swaps the page's content in from its
// direction, once the new day's real data is shown; the content follows a horizontal swipe.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Plan } from "../../src/m/pages/Plan";
import { Stats } from "../../src/m/pages/Stats";
import { Timeline } from "../../src/m/pages/Timeline";
import { parseMRoute } from "../../src/m/route";
import { swapIn } from "../../src/motion/swap";
import { EASE, osReduced, SETTLE, setReducedSource } from "../../src/motion/tokens";
import { J, session } from "../../src/predict/fixtures";
import { replaceHash } from "../../src/route";
import { V2TestProvider } from "../helpers";
import { plServer } from "../pl-serve";
import { installAnim, uninstallAnim } from "./anim-env";
import { gate } from "./gate";

vi.mock("../../src/motion/swap", () => ({ swapIn: vi.fn() }));
const swaps = vi.mocked(swapIn);

/** A page that follows the address, as the shell does (go() writes it with replaceHash). */
function Follow({ page: P }: { page: typeof Plan }) {
  const [h, setH] = useState(window.location.hash);
  useEffect(() => { const f = () => setH(window.location.hash); window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); }, []);
  return <P route={parseMRoute(h)} />;
}
const mount = (P: typeof Plan, hash: string) => {
  replaceHash(hash);
  return render(<V2TestProvider><Follow page={P} /></V2TestProvider>);
};
/** 统计's answers (the dashboard plServer does not have). */
function statsServer(ai?: unknown) {
  const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } });
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    const url = String(u);
    if (url.startsWith("/api/dashboard")) return json({ overview: { minutes: 600, active_days: 3, sessions: 31, tasks_done: 1, tokens: 1000, cost_usd: 1, cost_partial: false },
      time: { by_project: [], by_requester: [], weekly: [], unlinked_note_minutes: 0, unlinked_minutes: 0, by_task: [{ task_id: "T1", title: "案件1", minutes: 300 }] }, ai });
    const w = /\/api\/weeks\/(\d{4}-W\d{2})\/timeline/.exec(url);
    if (w) return json({ week: w[1], days: [], total_minutes: 0, unassigned: 0, hidden: 0 });
    return json({});
  }));
}
const rows = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>(".m-grp>.m-row")];
const targets = () => swaps.mock.calls.map((c) => c[0] as HTMLElement);
const dirs = () => [...new Set(swaps.mock.calls.map((c) => c[2]))];
/** One frame (rankDelay batches the rows of a frame). */
const frame = () => act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });

beforeEach(() => {
  installAnim();
  swaps.mockClear();
  vi.useFakeTimers({ toFake: ["Date", "performance"] });
  vi.setSystemTime(new Date(J("2026-10-02 14:20")));
});
afterEach(() => { vi.useRealTimers(); uninstallAnim(); setReducedSource(osReduced); replaceHash(""); });

describe("MD day swap", () => {
  it("计划 ›: once the new day's data is in, each content row swaps in once from the right; the day nav does not", async () => {
    plServer();
    const { container } = mount(Plan, "#/m/plan/2026-10-01");
    await waitFor(() => expect(rows(container)).toHaveLength(1));
    await frame();
    expect(swaps).not.toHaveBeenCalled();                                   // the first data shown: no swap
    fireEvent.click(screen.getByRole("button", { name: "后一天" }));
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    await waitFor(() => expect(swaps).toHaveBeenCalled());
    expect(dirs()).toEqual([1]);
    for (const r of rows(container)) expect(targets().filter((t) => t === r)).toHaveLength(1);
    expect(targets().some((t) => t.closest(".m-daynav"))).toBe(false);
    expect(new Set(targets()).size).toBe(targets().length);                 // each once
  });

  it("计划 ‹: from the left", async () => {
    plServer();
    const { container } = mount(Plan, "#/m/plan");
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    fireEvent.click(screen.getByRole("button", { name: "前一天" }));
    await waitFor(() => expect(rows(container)).toHaveLength(1));
    await waitFor(() => expect(swaps).toHaveBeenCalled());
    expect(dirs()).toEqual([-1]);
    expect(targets()).toContain(rows(container)[0]);
  });

  it("统计 range change: dir 0 (the world's own entrance, never sideways)", async () => {
    statsServer();
    const { container } = mount(Stats, "#/m/stats");
    await waitFor(() => expect(container.querySelectorAll(".m-cols > button")).toHaveLength(7));
    fireEvent.click(screen.getByRole("button", { name: "本月" }));
    await waitFor(() => expect(container.querySelectorAll(".m-cols > button")).toHaveLength(31));
    await waitFor(() => expect(swaps).toHaveBeenCalled());
    expect(dirs()).toEqual([0]);
    expect(targets().some((t) => t.matches(".m-seg") || t.closest(".m-seg"))).toBe(false);
  });
  it("统计 range change with the 每天 metric switch: its caption comes in like any caption, the switch stays put", async () => {
    statsServer({ daily: [] });
    const { container } = mount(Stats, "#/m/stats");
    await waitFor(() => expect(container.querySelector(".m-capseg .m-seg")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "本月" }));
    await waitFor(() => expect(container.querySelectorAll(".m-cols > button")).toHaveLength(31));
    await waitFor(() => expect(swaps).toHaveBeenCalled());
    expect(targets()).toContain(container.querySelector(".m-capseg>h2"));
    expect(targets().some((t) => t.matches(".m-capseg") || !!t.closest(".m-seg"))).toBe(false);
    expect(targets()).toContain(container.querySelector(".m-cap:not(.m-capseg)"));          // a plain caption, for comparison
  });

  it("no intent (the address changed by hand) and an expired intent: no swap", async () => {
    plServer();
    const { container } = mount(Plan, "#/m/plan");
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    act(() => { replaceHash("#/m/plan/2026-10-01"); });
    await waitFor(() => expect(rows(container)).toHaveLength(1));
    await frame();
    expect(swaps).not.toHaveBeenCalled();
    const open = gate((u) => u.startsWith("/api/day-plans/2026-09-30"));
    fireEvent.click(screen.getByRole("button", { name: "前一天" }));
    await waitFor(() => expect(screen.getByText("更新中…")).toBeInTheDocument());
    act(() => { vi.advanceTimersByTime(SETTLE.cap + 1); });                // the intent outlives its cap
    open();
    await waitFor(() => expect(screen.queryByText("更新中…")).toBeNull());
    await frame();
    expect(swaps).not.toHaveBeenCalled();
  });

  it("while the new day is kept stale (still loading): no swap; once it lands, one per row", async () => {
    plServer();
    const { container } = mount(Plan, "#/m/plan");
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    const open = gate((u) => u.startsWith("/api/day-plans/2026-10-01"));
    fireEvent.click(screen.getByRole("button", { name: "前一天" }));
    await waitFor(() => expect(screen.getByText("更新中…")).toBeInTheDocument());
    await frame();
    expect(swaps).not.toHaveBeenCalled();
    open();
    await waitFor(() => expect(rows(container)).toHaveLength(1));
    await waitFor(() => expect(swaps).toHaveBeenCalled());
    expect(targets().filter((t) => t === rows(container)[0])).toHaveLength(1);
    const n = swaps.mock.calls.length;
    await frame();
    expect(swaps.mock.calls.length).toBe(n);                                // once, not again on a later render
  });

  it("a second ‹ while the first day is still loading: one swap, for the day finally shown, from the left", async () => {
    plServer();
    const { container } = mount(Plan, "#/m/plan");
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    const open = gate((u) => u.startsWith("/api/day-plans/2026-10-01") || u.startsWith("/api/day-plans/2026-09-30"));
    fireEvent.click(screen.getByRole("button", { name: "前一天" }));
    await waitFor(() => expect(screen.getByText("更新中…")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "前一天" }));
    open();
    await waitFor(() => expect(screen.getByText("9/30 周三")).toBeInTheDocument());
    await waitFor(() => expect(screen.queryByText("更新中…")).toBeNull());
    await waitFor(() => expect(swaps).toHaveBeenCalled());
    expect(dirs()).toEqual([-1]);
    const n = swaps.mock.calls.length;
    await frame();
    expect(swaps.mock.calls.length).toBe(n);
  });

  it("时间线 ‹ within a cached week: swaps at once", async () => {
    plServer();
    const { container } = mount(Timeline, "#/m/tl");
    await waitFor(() => expect(container.querySelector(".m-grp")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "前一天" }));
    await waitFor(() => expect(swaps).toHaveBeenCalled());
    expect(dirs()).toEqual([-1]);
    expect(targets().some((t) => t.closest(".m-daynav,.m-seg"))).toBe(false);
  });

  it("anim=off: no swap", async () => {
    setReducedSource(() => true);
    plServer();
    const { container } = mount(Plan, "#/m/plan");
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    fireEvent.click(screen.getByRole("button", { name: "前一天" }));
    await waitFor(() => expect(rows(container)).toHaveLength(1));
    await frame(); await frame();
    expect(swaps).not.toHaveBeenCalled();
  });
});

describe("MD2 swipe follow", () => {
  const stack = (c: HTMLElement) => c.querySelector<HTMLElement>(".m-stack")!;
  const tx = (el: HTMLElement) => { const m = /translateX\((-?[\d.]+)px\)/.exec(el.style.transform); return m ? Number(m[1]) : null; };
  /** A touch from (200, 300) on `el`, moved by (dx, dy); `end` lifts it there. */
  function drag(el: HTMLElement, dx: number, dy: number, end = true) {
    fireEvent.touchStart(el, { touches: [{ clientX: 200, clientY: 300 }] });
    const moved = fireEvent.touchMove(el, { touches: [{ clientX: 200 + dx, clientY: 300 + dy }] });
    if (end) fireEvent.touchEnd(el, { changedTouches: [{ clientX: 200 + dx, clientY: 300 + dy }] });
    return moved;
  }
  const animate = () => vi.spyOn(Element.prototype, "animate");
  /** The return glides animate() was asked for, on the content rows. */
  const returns = (spy: ReturnType<typeof animate>) => spy.mock.calls
    .filter((c) => String((c[0] as Keyframe[])[0]?.transform ?? "").startsWith("translateX"))
    .map((c) => (c[1] as KeyframeAnimationOptions).easing);

  it("dx 200: the content rows are held damped, under 48px (and over 40); the day nav never moves", async () => {
    plServer();
    const { container } = mount(Plan, "#/m/plan");
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    drag(rows(container)[0], 200, 0, false);
    for (const r of rows(container)) { const x = tx(r)!; expect(Math.abs(x)).toBeLessThanOrEqual(48); expect(Math.abs(x)).toBeGreaterThan(40); }
    expect(container.querySelector<HTMLElement>(".m-daynav")!.style.transform).toBe("");
  });

  it("dx 20, dy 30 (a scroll): no transform and the touch is not prevented", async () => {
    plServer();
    const { container } = mount(Plan, "#/m/plan");
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    expect(drag(rows(container)[0], 20, 30, false)).toBe(true);           // default not prevented: the page scrolls
    for (const r of rows(container)) expect(r.style.transform).toBe("");
  });

  it("a short drag (dx 40) let go: springs back (EASE.spring), the day stays", async () => {
    plServer();
    const { container } = mount(Plan, "#/m/plan");
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    const spy = animate();
    drag(rows(container)[0], 40, 0);
    expect(new Set(returns(spy))).toEqual(new Set([EASE.spring]));
    for (const r of rows(container)) expect(r.style.transform).toBe("");
    expect(window.location.hash).toBe("#/m/plan");
  });

  it("a long drag (dx −150) let go: back with EASE.out, the next day", async () => {
    plServer();
    const { container } = mount(Plan, "#/m/plan/2026-10-01");
    await waitFor(() => expect(rows(container)).toHaveLength(1));
    const spy = animate();
    drag(rows(container)[0], -150, 0);
    expect(new Set(returns(spy))).toEqual(new Set([EASE.out]));
    expect(window.location.hash).toBe("#/m/plan");                         // 10/2 = today
  });

  it("a long drag at today + 7: back with EASE.out, the day stays (the gesture turned, the date could not)", async () => {
    plServer();
    const { container } = mount(Plan, "#/m/plan/2026-10-09");
    await screen.findByText(/10\/9/);
    const spy = animate();
    drag(stack(container), -150, 0);
    expect(returns(spy).length).toBeGreaterThan(0);
    expect(new Set(returns(spy))).toEqual(new Set([EASE.out]));
    expect(window.location.hash).toBe("#/m/plan/2026-10-09");
  });

  it("a touch that starts in the add box: nothing follows", async () => {
    plServer();
    const { container } = mount(Plan, "#/m/plan");
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    drag(screen.getByRole("textbox", { name: "新增一条…" }), 200, 0, false);
    for (const r of rows(container)) expect(r.style.transform).toBe("");
  });

  it("touchcancel: the content goes back (spring), the day stays", async () => {
    plServer();
    const { container } = mount(Plan, "#/m/plan");
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    const spy = animate();
    drag(rows(container)[0], -150, 0, false);
    fireEvent.touchCancel(rows(container)[0], { changedTouches: [] });
    for (const r of rows(container)) expect(r.style.transform).toBe("");
    expect(new Set(returns(spy))).toEqual(new Set([EASE.spring]));
    expect(window.location.hash).toBe("#/m/plan");
  });

  it("grabbed again while the return still runs: that return is finished, the finger holds the rows", async () => {
    plServer();
    const { container } = mount(Plan, "#/m/plan");
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    drag(rows(container)[0], 40, 0);                                        // let go: a spring return is running
    const r0 = rows(container)[0];
    expect(r0.getAnimations()).toHaveLength(1);
    drag(r0, 100, 0, false);
    expect(r0.getAnimations()).toHaveLength(0);                             // finished, not fighting the inline transform
    expect(tx(r0)).toBeGreaterThan(20);
  });

  it("an endless animation on a row (finish() throws) does not stop the drag", async () => {
    plServer();
    const { container } = mount(Plan, "#/m/plan");
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    const r0 = rows(container)[0];
    vi.spyOn(r0, "getAnimations").mockReturnValue([{ finish() { throw new DOMException("infinite", "InvalidStateError"); } } as unknown as Animation]);
    expect(() => drag(r0, 100, 0, false)).not.toThrow();
    for (const r of rows(container)) expect(tx(r)).toBeGreaterThan(20);
  });

  it("review M1: 时间线 swiped into a week not loaded: the kept day stays the same rows, its return glide is not cut", async () => {
    plServer({ sessions: [session("x", "2026-09-27 10:00", "2026-09-27 11:00", { task_id: null, summary: "周日的一条" })] });
    const { container } = mount(Timeline, "#/m/tl/2026-09-27");
    await waitFor(() => expect(rows(container)).toHaveLength(1));
    const r0 = rows(container)[0];
    const open = gate((u) => u.startsWith("/api/weeks/2026-W39/"));
    drag(r0, 150, 0);                                                       // → 9/26, the week before
    expect(window.location.hash).toBe("#/m/tl/2026-09-26");
    await waitFor(() => expect(screen.getByText("更新中…")).toBeInTheDocument());
    expect(rows(container)[0]).toBe(r0);                                    // the same node: not remounted
    expect(r0.isConnected).toBe(true);
    expect(r0.getAnimations()).toHaveLength(1);                             // the EASE.out return still runs on it
    open();
    await waitFor(() => expect(screen.queryByText("更新中…")).toBeNull());
  });

  it("anim=off: no transform, no animation, the day still turns", async () => {
    setReducedSource(() => true);
    plServer();
    const { container } = mount(Plan, "#/m/plan/2026-10-01");
    await waitFor(() => expect(rows(container)).toHaveLength(1));
    const spy = animate();
    drag(rows(container)[0], -150, 0, false);
    expect(rows(container)[0].style.transform).toBe("");
    fireEvent.touchEnd(rows(container)[0], { changedTouches: [{ clientX: 50, clientY: 300 }] });
    expect(spy).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("#/m/plan");
  });
});
