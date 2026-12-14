// web/test/m/Timeline.test.tsx
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { startTransition, Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Timeline } from "../../src/m/pages/Timeline";
import { parseMRoute } from "../../src/m/route";
import { J, session, task } from "../../src/predict/fixtures";
import { weekTl } from "../tl-fixtures";
import { V2TestProvider } from "../helpers";
import { gate } from "./gate";

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
let S = [
  session("b", "2026-10-02 11:00", "2026-10-02 11:30", { task_id: null, summary: "未关联的调查" }),
  session("a", "2026-10-02 09:00", "2026-10-02 10:00", { task_id: "T1", summary: "帳票の修正" }),
];
const BASE = S;
function serve(fail = false) {
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    const url = String(u);
    if (fail) return json({ error: "boom" }, 404);
    if (url.startsWith("/api/weeks/2026-W40/timeline")) return json(weekTl("2026-W40", "2026-09-27", S));
    if (url.startsWith("/api/weeks/")) return json({ week: "x", days: [], total_minutes: 0, unassigned: 0, hidden: 0 });
    if (url.startsWith("/api/tasks")) return json([task("T1", "alpha 改修")]);
    return json({});
  }));
}
const page = (hash: string) => render(<V2TestProvider><Timeline route={parseMRoute(hash)} /></V2TestProvider>);

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(J("2026-10-02 14:20"))); window.location.hash = "#/m/tl"; });
afterEach(() => { S = BASE; vi.useRealTimers(); vi.unstubAllGlobals(); window.location.hash = ""; });

describe("时间线 (phone)", () => {
  it("lists the day's sessions by start time with their 案件", async () => {
    serve();
    const { container } = page("#/m/tl");
    await waitFor(() => expect(container.querySelectorAll(".m-row")).toHaveLength(2));
    expect([...container.querySelectorAll(".m-time")].map((e) => e.textContent)).toEqual(["09:00", "11:00"]);
    await waitFor(() => expect(container.querySelector(".m-row .m-t1")).toHaveTextContent("alpha 改修"));
    expect(screen.getByText("10/2 周五 · 今天")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "后一天" })).toBeDisabled();
  });
  it("on Sunday 10/25 the default week is W44 (Sun→Sat)", async () => {
    vi.setSystemTime(new Date(J("2026-10-25 10:00")));
    serve();
    page("#/m/tl");
    await waitFor(() => {
      const weeks = vi.mocked(globalThis.fetch).mock.calls.map(([u]) => String(u)).filter((u) => u.startsWith("/api/weeks/"));
      expect(weeks.length).toBeGreaterThan(0);
      expect(weeks.every((u) => u.startsWith("/api/weeks/2026-W44/timeline"))).toBe(true);
    });
  });
  it("只看未关联 keeps the unlinked ones and writes it in the address", async () => {
    serve();
    const { container } = page("#/m/tl?un=1");
    await waitFor(() => expect(container.querySelectorAll(".m-row")).toHaveLength(1));
    expect(container.querySelector(".m-row .m-t1")).toHaveTextContent("未关联");
    fireEvent.click(screen.getByRole("button", { name: "全部" }));
    expect(window.location.hash).toBe("#/m/tl");
  });
  it("the previous day goes into the address; an empty day says so", async () => {
    serve();
    page("#/m/tl/2026-09-30");
    expect(await screen.findByText("这一天没有记录")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "前一天" }));
    expect(window.location.hash).toBe("#/m/tl/2026-09-29");
  });
  it("a future date in the address shows today", async () => {
    serve();
    page("#/m/tl/2026-10-05");
    expect(await screen.findByText("10/2 周五 · 今天")).toBeInTheDocument();
  });
  it("opens a session read-only, full summary", async () => {
    serve();
    const { container } = page("#/m/tl");
    await waitFor(() => expect(container.querySelector(".m-row .m-t1")).toHaveTextContent("alpha 改修"));
    fireEvent.click(container.querySelectorAll(".m-row")[0]);
    expect(screen.getByRole("dialog", { name: "alpha 改修" })).toHaveTextContent("帳票の修正");
  });
  it("a swipe inside the open sheet neither changes the date nor closes it", async () => {
    serve();
    const { container } = page("#/m/tl");
    await waitFor(() => expect(container.querySelector(".m-row .m-t1")).toHaveTextContent("alpha 改修"));
    fireEvent.click(container.querySelectorAll(".m-row")[0]);
    const dlg = screen.getByRole("dialog", { name: "alpha 改修" });
    fireEvent.touchStart(dlg, { touches: [{ clientX: 300, clientY: 400 }] });
    fireEvent.touchEnd(dlg, { changedTouches: [{ clientX: 40, clientY: 405 }] });
    expect(window.location.hash).toBe("#/m/tl");
    expect(screen.getByRole("dialog", { name: "alpha 改修" })).toBeInTheDocument();
  });
  it("the filter is a segmented group named 筛选", async () => {
    serve();
    const { container } = page("#/m/tl");
    await waitFor(() => expect(container.querySelectorAll(".m-row")).toHaveLength(2));
    const grp = screen.getByRole("group", { name: "筛选" });
    expect(grp).toHaveClass("m-seg");
    fireEvent.click(screen.getByRole("button", { name: "只看未关联" }));
    expect(window.location.hash).toBe("#/m/tl?un=1");
  });
  it("B2: a session cut by midnight shows the day's share against the whole", async () => {
    S = [session("c", "2026-10-01 21:21", "2026-10-02 00:41", { task_id: "T1", minutes_override: 200 })];
    serve();
    const { container } = page("#/m/tl");
    await waitFor(() => expect(container.querySelectorAll(".m-row")).toHaveLength(1));
    fireEvent.click(container.querySelector(".m-row")!);
    expect(screen.getByRole("dialog")).toHaveTextContent("当天 41 分 · 全程 200 分");
  });
  it("B2: equal day and whole minutes show the single figure", async () => {
    S = [session("d", "2026-10-02 09:00", "2026-10-02 10:00", { task_id: "T1" })];
    serve();
    const { container } = page("#/m/tl");
    await waitFor(() => expect(container.querySelectorAll(".m-row")).toHaveLength(1));
    fireEvent.click(container.querySelector(".m-row")!);
    const dlg = screen.getByRole("dialog");
    expect(dlg).toHaveTextContent("60分");
    expect(dlg).not.toHaveTextContent("全程");
  });
  it("error with retry", async () => {
    serve(true);
    page("#/m/tl");
    expect(await screen.findByRole("button", { name: "重新载入" })).toBeInTheDocument();
  });
  it("a week not loaded yet keeps the last day on screen, marked 更新中 and inert — no skeleton, no false empty", async () => {
    serve();
    const ui = (hash: string) => <V2TestProvider><Timeline route={parseMRoute(hash)} /></V2TestProvider>;
    const { container, rerender } = render(ui("#/m/tl"));
    await waitFor(() => expect(container.querySelectorAll(".m-row")).toHaveLength(2));
    const open = gate((u) => u.startsWith("/api/weeks/2026-W39/"));
    rerender(ui("#/m/tl/2026-09-26"));                              // Saturday of the week before: another cache key
    await waitFor(() => expect(screen.getByText("更新中…")).toBeInTheDocument());
    expect(container.querySelector(".m-skel")).toBeNull();
    expect(screen.queryByText("这一天没有记录")).toBeNull();
    expect(container.querySelectorAll(".m-row")).toHaveLength(2);
    expect(container.querySelector(".m-grp")).toHaveAttribute("inert");
    open();
    expect(await screen.findByText("这一天没有记录")).toBeInTheDocument();
    expect(screen.queryByText("更新中…")).toBeNull();
    expect(container.querySelector(".m-grp")).not.toHaveAttribute("inert");
  });
  it("kept placeholder with no day of it shown: the skeleton, not a false 这一天没有记录", async () => {
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      const url = String(u);
      if (url.startsWith("/api/weeks/2026-W39/")) return json({ week: "2026-W39", days: [], total_minutes: 0, unassigned: 0, hidden: 0 });   // no row for any day
      if (url.startsWith("/api/weeks/")) return json(weekTl("2026-W38", "2026-09-13", []));
      if (url.startsWith("/api/tasks")) return json([]);
      return json({});
    }));
    const ui = (hash: string) => <V2TestProvider><Timeline route={parseMRoute(hash)} /></V2TestProvider>;
    const { container, rerender } = render(ui("#/m/tl/2026-09-26"));
    expect(await screen.findByText("这一天没有记录")).toBeInTheDocument();     // a real answer with no row: empty is true
    const open = gate((u) => u.startsWith("/api/weeks/2026-W38/"));
    rerender(ui("#/m/tl/2026-09-19"));
    await waitFor(() => expect(container.querySelector(".m-skel")).not.toBeNull());
    expect(screen.queryByText("这一天没有记录")).toBeNull();
    open();
    expect(await screen.findByText("这一天没有记录")).toBeInTheDocument();
  });
  it("the next week failing to load: ErrorState replaces 更新中 and the last day's sessions", async () => {
    serve();
    const inner = globalThis.fetch;
    // a status the client does not retry (shouldRetry), so the failure lands at once
    vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => (String(u).startsWith("/api/weeks/2026-W39/") ? json({ error: "boom" }, 404) : inner(u, init))));
    const ui = (hash: string) => <V2TestProvider><Timeline route={parseMRoute(hash)} /></V2TestProvider>;
    const { container, rerender } = render(ui("#/m/tl"));
    await waitFor(() => expect(container.querySelectorAll(".m-row")).toHaveLength(2));
    const open = gate((u) => u.startsWith("/api/weeks/2026-W39/"));
    rerender(ui("#/m/tl/2026-09-26"));
    await waitFor(() => expect(screen.getByText("更新中…")).toBeInTheDocument());
    open();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("更新中…")).toBeNull();
    expect(container.querySelectorAll(".m-row")).toHaveLength(0);
  });
  it("N1 LOW-2: a render React throws away (a suspended transition) does not become the day kept while stale", async () => {
    S = [...BASE, session("y", "2026-10-01 09:00", "2026-10-01 10:00", { task_id: null, summary: "昨天的一条" })];
    serve();
    const never = new Promise<never>(() => {});
    function Block({ on }: { on: boolean }) { if (on) throw never; return null; }
    const ui = (hash: string, block: boolean) => (
      <V2TestProvider><Suspense fallback={<p>fallback</p>}><Timeline route={parseMRoute(hash)} /><Block on={block} /></Suspense></V2TestProvider>
    );
    const { container, rerender } = render(ui("#/m/tl", false));
    await waitFor(() => expect(container.querySelectorAll(".m-row")).toHaveLength(2));
    // 10/1 (the same, cached week) rendered in a transition that suspends: never committed, 10/2 stays on screen
    act(() => { startTransition(() => { rerender(ui("#/m/tl/2026-10-01", true)); }); });
    expect(screen.queryByText("fallback")).toBeNull();
    expect(container.querySelectorAll(".m-row")).toHaveLength(2);
    const open = gate((u) => u.startsWith("/api/weeks/2026-W39/"));
    rerender(ui("#/m/tl/2026-09-26", false));                       // a week not loaded: the last day shown is kept
    await waitFor(() => expect(screen.getByText("更新中…")).toBeInTheDocument());
    expect([...container.querySelectorAll(".m-t2")].map((e) => e.textContent)).toEqual(["帳票の修正", "未关联的调查"]);   // 10/2's, never 10/1's
    open();
    expect(await screen.findByText("这一天没有记录")).toBeInTheDocument();
  });
});
