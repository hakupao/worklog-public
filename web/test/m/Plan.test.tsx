// web/test/m/Plan.test.tsx
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastHost } from "../../src/components/Toast";
import { Plan } from "../../src/m/pages/Plan";
import { PlanGoneError, usePlanActions } from "../../src/m/pages/planActions";
import { PlanSheet } from "../../src/m/pages/PlanSheet";
import { dayItem } from "../../src/predict/fixtures";
import { parseMRoute } from "../../src/m/route";
import { J } from "../../src/predict/fixtures";
import { V2TestProvider } from "../helpers";
import { conflict, plServer } from "../pl-serve";
import { LIMIT, osReduced, setReducedSource } from "../../src/motion/tokens";
import { installAnim, uninstallAnim } from "./anim-env";
import { gate } from "./gate";

const page = (hash = "#/m/plan") => render(<V2TestProvider><Plan route={parseMRoute(hash)} /><ToastHost /></V2TestProvider>);
const rows = (c: HTMLElement) => [...c.querySelectorAll(".m-open .m-t1")].map((e) => e.firstChild?.textContent);

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(J("2026-10-02 14:20"))); window.location.hash = "#/m/plan"; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); window.location.hash = ""; });

describe("计划 (phone)", () => {
  it("lists today's items in order with goal / AI lines", async () => {
    plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toEqual(["worklog 上线验证", "HARBOR2 Mapping", "电话确认"]));
    expect(screen.getByText("目标：至少 1 个 domain")).toBeInTheDocument();
    expect(screen.getByText("10/2 周五 · 今天")).toBeInTheDocument();
  });
  it("the box toggles 完成 ↔ 未做 as a manual status", async () => {
    const s = plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    const boxes = screen.getAllByRole("button", { name: "切换完成" });
    fireEvent.click(boxes[1]);                                       // D2: none → done
    await waitFor(() => expect(s.calls).toHaveLength(1));
    expect(s.calls[0]).toMatchObject({ method: "PATCH", url: "/api/day-plan-items/D2", body: { manual_status: "done" } });
    fireEvent.click(boxes[0]);                                       // D1: AI done → none
    await waitFor(() => expect(s.calls).toHaveLength(2));
    expect(s.calls[1].body).toMatchObject({ manual_status: "none" });
  });
  it("double tap sends one PATCH", async () => {
    const s = plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    let release!: () => void;
    s.failNext((m) => (m === "PATCH" ? new Promise<Response>((res) => { release = () => {
      const it = Object.assign(s.db.days["2026-10-02"]!.items[1], { manual_status: "done" as const, final_status: "done" as const, updated_at: "2026-09-01T00:00:01.000Z" });   // the server applies it, then answers
      res(new Response(JSON.stringify(it), { status: 200, headers: { "Content-Type": "application/json" } }));
    }; }) : null));
    const box = screen.getAllByRole("button", { name: "切换完成" })[1];
    fireEvent.click(box);
    await waitFor(() => expect(s.calls.filter((c) => c.method === "PATCH")).toHaveLength(1));
    fireEvent.click(box);                                            // dropped: the same toggle is still in flight
    release();
    await waitFor(() => expect(screen.getAllByRole("button", { name: "切换完成" })[1]).toHaveAttribute("aria-pressed", "true"));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(s.calls.filter((c) => c.method === "PATCH")).toHaveLength(1);
  });
  it("adds an item and keeps the cursor in the box; IME Enter does not submit", async () => {
    const s = plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    const input = screen.getByRole("textbox", { name: "新增一条…" });
    fireEvent.change(input, { target: { value: "にほんご" } });
    expect(fireEvent.keyDown(input, { key: "Enter", keyCode: 229 })).toBe(false);   // default prevented: no implicit submit
    expect(s.calls).toHaveLength(0);
    fireEvent.change(input, { target: { value: "新的一条" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(s.calls[0]).toMatchObject({ method: "POST", url: "/api/day-plans/2026-10-02/items", body: { text: "新的一条" } }));
    await waitFor(() => expect(input).toHaveValue(""));
    expect(document.activeElement).toBe(input);
  });
  it("two rapid submits add one row", async () => {
    const s = plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    const input = screen.getByRole("textbox", { name: "新增一条…" });
    fireEvent.change(input, { target: { value: "只加一次" } });
    const form = input.closest("form")!;
    fireEvent.submit(form); fireEvent.submit(form);
    await waitFor(() => expect(input).toHaveValue(""));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(s.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    fireEvent.change(input, { target: { value: "再加一条" } });      // a later add of other text still works
    fireEvent.submit(form);
    await waitFor(() => expect(s.calls.filter((c) => c.method === "POST")).toHaveLength(2));
  });
  it("Enter during an IME composition (compositionstart seen) does not submit", async () => {
    plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    const input = screen.getByRole("textbox", { name: "新增一条…" });
    fireEvent.compositionStart(input);
    expect(fireEvent.keyDown(input, { key: "Enter", keyCode: 13 })).toBe(false);
    fireEvent.compositionEnd(input);
    expect(fireEvent.keyDown(input, { key: "Enter", keyCode: 13 })).toBe(true);
  });
  it("edits only the changed fields; 按 AI sends manual_status null", async () => {
    const s = plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    fireEvent.click(container.querySelectorAll(".m-open")[2]);       // D3 (manual partial)
    const dlg = screen.getByRole("dialog", { name: "编辑安排" });
    fireEvent.change(screen.getByLabelText("内容"), { target: { value: "电话确认（客户）" } });
    fireEvent.click(screen.getByRole("button", { name: "按 AI" }));
    fireEvent.click(screen.getByRole("button", { name: "[保存]" }));
    await waitFor(() => expect(s.calls).toHaveLength(1));
    expect(s.calls[0].body).toEqual({ updated_at: expect.any(String), text: "电话确认（客户）", manual_status: null });
    await waitFor(() => expect(dlg).not.toBeInTheDocument());
  });
  it("409 keeps the draft and says it was refreshed", async () => {
    const s = plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    fireEvent.click(container.querySelectorAll(".m-open")[2]);
    fireEvent.change(screen.getByLabelText("具体目标（完成到什么程度）"), { target: { value: "打给两家" } });
    const d3 = s.db.days["2026-10-02"]!.items[2];
    d3.text = "电话确认（服务器改过）"; d3.updated_at = "2026-09-01T00:00:09.000Z";   // changed elsewhere: the token the page holds is stale
    fireEvent.click(screen.getByRole("button", { name: "[保存]" }));
    expect(await screen.findByText(/已在别处被修改/)).toBeInTheDocument();
    await waitFor(() => expect(rows(container)).toContain("电话确认（服务器改过）"));   // the list shows the server's row
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText("具体目标（完成到什么程度）")).toHaveValue("打给两家");
    expect(screen.getByLabelText("内容")).toHaveValue("电话确认（服务器改过）");   // untouched field follows the server
    fireEvent.click(screen.getByRole("button", { name: "[保存]" }));                  // saving again sends only the user's change
    await waitFor(() => expect(s.calls).toHaveLength(2));
    expect(s.calls[1].body).toEqual({ updated_at: "2026-09-01T00:00:09.000Z", detail: "打给两家" });
    expect(d3.text).toBe("电话确认（服务器改过）");
  });
  it("an edit made elsewhere while the sheet is open is not overwritten by untouched fields", () => {
    const save = vi.fn().mockResolvedValue({});
    const v1 = dayItem({ id: "D3", text: "电话确认", detail: "旧目标", manual_status: "partial", updated_at: "2026-10-02T00:00:00Z" });
    const ui = (item: typeof v1) => <V2TestProvider><PlanSheet item={item} act={{ save } as never} onClose={() => {}} /><ToastHost /></V2TestProvider>;
    const { rerender } = render(ui(v1));
    fireEvent.change(screen.getByLabelText("具体目标（完成到什么程度）"), { target: { value: "我的目标" } });
    fireEvent.click(screen.getByRole("button", { name: "完成" }));
    rerender(ui({ ...v1, text: "电话确认（桌面改过）", detail: "桌面目标", updated_at: "2026-10-02T00:00:05Z" }));   // a refetch brings the desktop's edit
    expect(screen.getByLabelText("内容")).toHaveValue("电话确认（桌面改过）");
    expect(screen.getByLabelText("具体目标（完成到什么程度）")).toHaveValue("我的目标");      // the user's typing stays
    fireEvent.click(screen.getByRole("button", { name: "[保存]" }));
    expect(save).toHaveBeenCalledWith("D3", { detail: "我的目标", manual_status: "done" });
  });
  it("B8: a trailing space alone is not an edit, so the untouched field follows the server", () => {
    const save = vi.fn().mockResolvedValue({});
    const v1 = dayItem({ id: "D3", text: "电话确认", detail: "", manual_status: null, updated_at: "2026-10-02T00:00:00Z" });
    const ui = (item: typeof v1) => <V2TestProvider><PlanSheet item={item} act={{ save } as never} onClose={() => {}} /><ToastHost /></V2TestProvider>;
    const { rerender } = render(ui(v1));
    fireEvent.change(screen.getByLabelText("内容"), { target: { value: "电话确认 " } });   // only a trailing space
    rerender(ui({ ...v1, text: "电话确认（桌面改过）", updated_at: "2026-10-02T00:00:05Z" }));
    expect(screen.getByLabelText("内容")).toHaveValue("电话确认（桌面改过）");
    fireEvent.click(screen.getByRole("button", { name: "[保存]" }));
    expect(save).not.toHaveBeenCalled();   // nothing changed here: no PATCH at all, so no text in one
  });
  it("B8: a stored detail with a trailing newline, untouched, still follows the server", () => {
    const save = vi.fn().mockResolvedValue({});
    const v1 = dayItem({ id: "D3", text: "电话确认", detail: "x\n", manual_status: null, updated_at: "2026-10-02T00:00:00Z" });
    const ui = (item: typeof v1) => <V2TestProvider><PlanSheet item={item} act={{ save } as never} onClose={() => {}} /><ToastHost /></V2TestProvider>;
    const { rerender } = render(ui(v1));
    rerender(ui({ ...v1, detail: "新目标", updated_at: "2026-10-02T00:00:05Z" }));
    expect(screen.getByLabelText("具体目标（完成到什么程度）")).toHaveValue("新目标");
  });
  it("B8: a stored detail with a trailing newline, untouched, is not sent when only the text changes", () => {
    const save = vi.fn().mockResolvedValue({});
    const v1 = dayItem({ id: "D3", text: "电话确认", detail: "x\n", manual_status: null, updated_at: "2026-10-02T00:00:00Z" });
    render(<V2TestProvider><PlanSheet item={v1} act={{ save } as never} onClose={() => {}} /><ToastHost /></V2TestProvider>);
    fireEvent.change(screen.getByLabelText("内容"), { target: { value: "电话确认（改）" } });
    fireEvent.click(screen.getByRole("button", { name: "[保存]" }));
    expect(save).toHaveBeenCalledWith("D3", { text: "电话确认（改）" });
  });
  it("B8: a trailing space on the text plus a real detail edit sends only the detail", () => {
    const save = vi.fn().mockResolvedValue({});
    const v1 = dayItem({ id: "D3", text: "电话确认", detail: "旧目标", manual_status: null, updated_at: "2026-10-02T00:00:00Z" });
    render(<V2TestProvider><PlanSheet item={v1} act={{ save } as never} onClose={() => {}} /><ToastHost /></V2TestProvider>);
    fireEvent.change(screen.getByLabelText("内容"), { target: { value: "电话确认 " } });
    fireEvent.change(screen.getByLabelText("具体目标（完成到什么程度）"), { target: { value: "新目标" } });
    fireEvent.click(screen.getByRole("button", { name: "[保存]" }));
    expect(save).toHaveBeenCalledWith("D3", { detail: "新目标" });
  });
  it("Save is the primary cell of the action bar (B); Delete the danger one", () => {
    render(<V2TestProvider><PlanSheet item={dayItem({ id: "D1", text: "t" })} act={{ save: vi.fn() } as never} onClose={() => {}} /></V2TestProvider>);
    expect(screen.getByRole("button", { name: "[保存]" })).toHaveClass("ov-btn", "p");
    expect(screen.getByRole("button", { name: "[删除]" })).toHaveClass("ov-btn", "danger");
  });
  it("the status is a segmented control; 部分 then 保存 sends manual_status partial", async () => {
    const save = vi.fn().mockResolvedValue({});
    render(<V2TestProvider><PlanSheet item={dayItem({ id: "D1", text: "x", manual_status: null })} act={{ save } as never} onClose={() => {}} /><ToastHost /></V2TestProvider>);
    const grp = screen.getByRole("group", { name: "状态" });
    fireEvent.click(within(grp).getByRole("button", { name: "部分" }));
    fireEvent.click(screen.getByRole("button", { name: "[保存]" }));
    expect(save).toHaveBeenCalledWith("D1", { manual_status: "partial" });
  });
  it("the add button reads [添加]", async () => {
    plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    expect(screen.getByRole("button", { name: "[添加]" })).toBeInTheDocument();
  });
  it("a swipe inside the edit sheet changes neither the date nor the draft", async () => {
    plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    fireEvent.click(container.querySelectorAll(".m-open")[2]);
    fireEvent.change(screen.getByLabelText("内容"), { target: { value: "草稿" } });
    const sheet = screen.getByRole("dialog");
    fireEvent.touchStart(sheet, { touches: [{ clientX: 300, clientY: 400 }] });
    fireEvent.touchEnd(sheet, { changedTouches: [{ clientX: 100, clientY: 405 }] });
    expect(window.location.hash).toBe("#/m/plan");
    expect(screen.getByLabelText("内容")).toHaveValue("草稿");
  });
  it("a row deleted elsewhere: save is not reported as saved", async () => {
    const { result } = renderHook(() => usePlanActions("2026-10-02"), { wrapper: V2TestProvider });   // nothing cached: the row is gone
    await expect(result.current.save("D1", { text: "x" })).rejects.toBeInstanceOf(PlanGoneError);
    await expect(result.current.remove("D1")).resolves.toBeUndefined();
    const save = vi.fn().mockRejectedValue(new PlanGoneError());
    render(<V2TestProvider><PlanSheet item={dayItem({ id: "D1", text: "worklog 上线验证" })} act={{ save } as never} onClose={() => {}} /><ToastHost /></V2TestProvider>);
    fireEvent.change(screen.getByLabelText("内容"), { target: { value: "改了" } });
    fireEvent.click(screen.getByRole("button", { name: "[保存]" }));
    expect(await screen.findByText("这条已在别处删除")).toBeInTheDocument();
    expect(screen.queryByText("已保存")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
  it("delete needs a second tap", async () => {
    const s = plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    fireEvent.click(container.querySelectorAll(".m-open")[0]);
    fireEvent.click(screen.getByRole("button", { name: "[删除]" }));
    expect(s.calls).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "[再点一次删除]" }));
    await waitFor(() => expect(s.calls[0]).toMatchObject({ method: "DELETE" }));
    expect(s.calls[0].url).toMatch(/^\/api\/day-plan-items\/D1\?updated_at=/);
  });
  it("tomorrow is not started until asked; past +7 days the address falls back to today", async () => {
    const s = plServer();
    page("#/m/plan/2026-10-03");
    fireEvent.click(await screen.findByRole("button", { name: "[开始安排明天]" }));
    fireEvent.click(screen.getByRole("button", { name: "[开始安排明天]" }));      // double tap
    await waitFor(() => expect(s.calls[0]).toMatchObject({ method: "POST", url: "/api/day-plans/2026-10-03/start" }));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(s.calls.filter((c) => c.url.endsWith("/start"))).toHaveLength(1);
    render(<V2TestProvider><Plan route={parseMRoute("#/m/plan/2026-10-20")} /></V2TestProvider>);
    expect(await screen.findAllByText("10/2 周五 · 今天")).not.toHaveLength(0);
  });
  it("› stops at today + 7", async () => {
    plServer();
    page("#/m/plan/2026-10-09");
    await screen.findByText(/10\/9/);
    expect(screen.getByRole("button", { name: "后一天" })).toBeDisabled();
  });
  it("a day not loaded yet keeps the last day's plan, marked 更新中 and inert — no skeleton", async () => {
    plServer();
    const ui = (hash: string) => <V2TestProvider><Plan route={parseMRoute(hash)} /></V2TestProvider>;
    const { container, rerender } = render(ui("#/m/plan"));
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    const open = gate((u) => u.startsWith("/api/day-plans/2026-10-01"));
    rerender(ui("#/m/plan/2026-10-01"));
    await waitFor(() => expect(screen.getByText("更新中…")).toBeInTheDocument());
    expect(container.querySelector(".m-skel")).toBeNull();
    expect(rows(container)).toHaveLength(3);
    expect(container.querySelector(".m-grp")).toHaveAttribute("inert");
    expect(container.querySelector(".m-add")).toHaveAttribute("inert");
    open();
    await waitFor(() => expect(rows(container)).toEqual(["昨天的"]));
    expect(screen.queryByText("更新中…")).toBeNull();
    expect(container.querySelector(".m-grp")).not.toHaveAttribute("inert");
  });
  it("from a not-started day to one not loaded yet: the skeleton, never a false 未开始 for the new day", async () => {
    plServer();
    const ui = (hash: string) => <V2TestProvider><Plan route={parseMRoute(hash)} /></V2TestProvider>;
    const { container, rerender } = render(ui("#/m/plan/2026-10-03"));
    expect(await screen.findByRole("button", { name: /开始/ })).toBeInTheDocument();
    const open = gate((u) => u.startsWith("/api/day-plans/2026-10-01"));
    rerender(ui("#/m/plan/2026-10-01"));
    await waitFor(() => expect(container.querySelector(".m-skel")).not.toBeNull());
    expect(screen.queryByRole("button", { name: /开始/ })).toBeNull();
    open();
    await waitFor(() => expect(rows(container)).toEqual(["昨天的"]));
  });
  it("while the last day is kept, tapping one of its items opens no sheet (its rows belong to that day)", async () => {
    plServer();
    const ui = (hash: string) => <V2TestProvider><Plan route={parseMRoute(hash)} /></V2TestProvider>;
    const { container, rerender } = render(ui("#/m/plan"));
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    const open = gate((u) => u.startsWith("/api/day-plans/2026-10-01"));
    rerender(ui("#/m/plan/2026-10-01"));
    await waitFor(() => expect(screen.getByText("更新中…")).toBeInTheDocument());
    fireEvent.click(container.querySelectorAll(".m-open")[2]);       // jsdom ignores inert: editItem must stay null
    expect(screen.queryByRole("dialog")).toBeNull();
    open();
    await waitFor(() => expect(rows(container)).toEqual(["昨天的"]));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("the next day failing to load: ErrorState replaces 更新中 and the last day's items", async () => {
    plServer();
    const inner = globalThis.fetch;
    // a status the client does not retry (shouldRetry), so the failure lands at once
    vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => (String(u).startsWith("/api/day-plans/2026-10-01")
      ? new Response(JSON.stringify({ error: "boom" }), { status: 404, headers: { "Content-Type": "application/json" } }) : inner(u, init))));
    const ui = (hash: string) => <V2TestProvider><Plan route={parseMRoute(hash)} /></V2TestProvider>;
    const { container, rerender } = render(ui("#/m/plan"));
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    const open = gate((u) => u.startsWith("/api/day-plans/2026-10-01"));
    rerender(ui("#/m/plan/2026-10-01"));
    await waitFor(() => expect(screen.getByText("更新中…")).toBeInTheDocument());
    open();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("更新中…")).toBeNull();
    expect(rows(container)).toEqual([]);
  });
});

describe("计划 (phone) MP2: optimistic tick, list FLIP, add box", () => {
  const ok = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
  const marks = (c: HTMLElement) => [...c.querySelectorAll(".m-grp .m-x")].map((e) => e.textContent);
  /** Rows 46px apart under the group's top; everything else 0 (the FLIP reads boxes relative to the group). */
  function rowBoxes() {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const r = (top: number, h: number) => ({ left: 0, top, width: 390, height: h, right: 390, bottom: top + h, x: 0, y: top, toJSON() { return this; } }) as DOMRect;
      const p = this.parentElement;
      if (this.matches(".m-grp")) return r(100, 400);
      if (p?.matches(".m-grp") && !this.hasAttribute("data-ghost")) return r(100 + [...p.children].filter((e) => !e.hasAttribute("data-ghost")).indexOf(this) * 46, 46);
      return r(0, 0);
    });
  }
  const moves = (spy: ReturnType<typeof animSpy>, els: Element[]) => spy.mock.calls.filter((c, i) =>
    els.includes(spy.mock.contexts[i] as Element) && String((c[0] as Keyframe[])[0]?.transform ?? "").startsWith("translate("));
  const animSpy = () => vi.spyOn(Element.prototype, "animate");
  afterEach(() => { uninstallAnim(); setReducedSource(osReduced); });

  it("a tap shows [x] at once, before the write answers", async () => {
    const s = plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    s.failNext((m) => (m === "PATCH" ? new Promise<Response>(() => {}) : null));      // the write never answers
    fireEvent.click(screen.getAllByRole("button", { name: "切换完成" })[1]);          // D2: none → done
    expect(marks(container)[1]).toBe("[x]");
    expect(screen.getAllByRole("button", { name: "切换完成" })[1]).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(s.calls.filter((c) => c.method === "PATCH")).toHaveLength(1));
    expect(s.calls[0].body).toMatchObject({ manual_status: "done" });                   // the write is the same as ever
  });

  it("a write answered but the row's data never changes (a dropped write): the tick goes back after LIMIT.optimistic", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    vi.setSystemTime(new Date(J("2026-10-02 14:20")));
    const s = plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    s.failNext((m, u) => (m === "PATCH" ? ok(s.db.days["2026-10-02"]!.items.find((x) => u.includes(x.id))) : null));   // 200, row unchanged
    fireEvent.click(screen.getAllByRole("button", { name: "切换完成" })[1]);
    expect(marks(container)[1]).toBe("[x]");
    await waitFor(() => expect(s.calls.filter((c) => c.method === "PATCH")).toHaveLength(1));
    await act(async () => { await vi.advanceTimersByTimeAsync(LIMIT.optimistic - 500); });
    expect(marks(container)[1]).toBe("[x]");                                            // still waiting for the data
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(marks(container)[1]).toBe("[ ]");
  });

  it("a write that lands: the refetched row (new updated_at) shows the server's status, not the tick", async () => {
    const s = plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    s.failNext((m, u) => {
      if (m !== "PATCH") return null;
      const it = s.db.days["2026-10-02"]!.items.find((x) => u.includes(x.id))!;
      Object.assign(it, { manual_status: "partial", final_status: "partial", updated_at: "2026-09-01T00:00:05.000Z" });   // another device's answer wins
      return ok(it);
    });
    fireEvent.click(screen.getAllByRole("button", { name: "切换完成" })[1]);
    expect(marks(container)[1]).toBe("[x]");
    await waitFor(() => expect(marks(container)[1]).toBe("[~]"), { timeout: 2000 });   // well before LIMIT.optimistic
  });

  it("not started → [开始]: the add box comes in", async () => {
    plServer();
    page("#/m/plan/2026-10-03");
    fireEvent.click(await screen.findByRole("button", { name: "[开始安排明天]" }));
    expect(await screen.findByRole("textbox", { name: "新增一条…" })).toBeInTheDocument();
  });

  it("with motion: a not-started day's first load never shows the add box; a started day turning not-started folds it", async () => {
    installAnim();
    plServer();
    const seen: Element[] = [];
    const mo = new MutationObserver((rs) => rs.forEach((r) => r.addedNodes.forEach((n) => { if (n instanceof Element && (n.matches(".m-add") || n.querySelector(".m-add"))) seen.push(n); })));
    mo.observe(document.body, { subtree: true, childList: true });
    const ui = (hash: string) => <V2TestProvider><Plan route={parseMRoute(hash)} /></V2TestProvider>;
    const { container, rerender } = render(ui("#/m/plan/2026-10-03"));
    expect(await screen.findByRole("button", { name: "[开始安排明天]" })).toBeInTheDocument();
    mo.disconnect();
    expect(seen).toHaveLength(0);                                                        // no flash of a box that folds away
    rerender(ui("#/m/plan"));
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    const form = container.querySelector<HTMLElement>(".m-add")!;
    expect(form).not.toBeNull();
    const spy = animSpy();
    rerender(ui("#/m/plan/2026-10-03"));
    await screen.findByRole("button", { name: "[开始安排明天]" });
    const fold = spy.mock.calls.filter((_, i) => spy.mock.contexts[i] === form);
    expect(fold).toHaveLength(1);
    expect(fold[0][0]).toMatchObject({ height: expect.any(Array) });
    act(() => { form.getAnimations().forEach((a) => a.finish()); });
    await waitFor(() => expect(container.querySelector(".m-add")).toBeNull());
  });

  it("an added item moves the rows below it (FLIP); a tick moves nothing", async () => {
    installAnim();
    rowBoxes();
    const s = plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    const before = [...container.querySelectorAll(".m-grp>.m-row")];
    s.failNext((m) => {
      if (m !== "POST") return null;
      const it = dayItem({ id: "D0a", text: "最先的一条", sort: -1 });
      s.db.days["2026-10-02"]!.items.unshift(it);
      return ok(it, 201);
    });
    const spy = animSpy();
    const input = screen.getByRole("textbox", { name: "新增一条…" });
    fireEvent.change(input, { target: { value: "最先的一条" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(container.querySelectorAll(".m-grp>.m-row:not([data-ghost])")).toHaveLength(4));
    const m = moves(spy, before);
    expect(m).toHaveLength(3);                                                          // each old row glides down from 46px up
    for (const c of m) expect((c[0] as Keyframe[])[0].transform).toBe("translate(0px,-46px)");
    spy.mockClear();
    const s0 = [...container.querySelectorAll(".m-grp>.m-row")];
    fireEvent.click(screen.getAllByRole("button", { name: "切换完成" })[2]);
    await waitFor(() => expect(s.calls.filter((c) => c.method === "PATCH")).toHaveLength(1));
    await waitFor(() => expect(screen.getAllByRole("button", { name: "切换完成" })[2]).toHaveAttribute("aria-pressed", "true"));
    expect(moves(spy, s0)).toHaveLength(0);
  });

  it("a deleted item leaves a ghost that fades; the rows below move up", async () => {
    installAnim();
    rowBoxes();
    const s = plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    const [, d2, d3] = [...container.querySelectorAll(".m-grp>.m-row")];
    const spy = animSpy();
    fireEvent.click(container.querySelectorAll(".m-open")[0]);
    fireEvent.click(screen.getByRole("button", { name: "[删除]" }));
    fireEvent.click(screen.getByRole("button", { name: "[再点一次删除]" }));
    await waitFor(() => expect(container.querySelectorAll(".m-grp>.m-row:not([data-ghost])")).toHaveLength(2));
    expect(container.querySelectorAll(".m-grp>[data-ghost]")).toHaveLength(1);
    expect(moves(spy, [d2, d3])).toHaveLength(2);
    expect(s.calls[0]).toMatchObject({ method: "DELETE" });
  });

  it("anim=off: the tick still shows at once, with no fade and no glide", async () => {
    installAnim();
    setReducedSource(() => true);
    const s = plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    s.failNext((m) => (m === "PATCH" ? new Promise<Response>(() => {}) : null));
    const spy = animSpy();
    fireEvent.click(screen.getAllByRole("button", { name: "切换完成" })[1]);
    expect(marks(container)[1]).toBe("[x]");
    expect(spy).not.toHaveBeenCalled();
  });

  it("the tick fades in when it changes (tap, EASE.out)", async () => {
    installAnim();
    const s = plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    s.failNext((m) => (m === "PATCH" ? new Promise<Response>(() => {}) : null));
    const spy = animSpy();
    fireEvent.click(screen.getAllByRole("button", { name: "切换完成" })[1]);
    const mark = container.querySelectorAll(".m-grp .m-x")[1];
    const fade = spy.mock.calls.filter((_, i) => spy.mock.contexts[i] === mark);
    expect(fade).toHaveLength(1);
    expect(fade[0][0]).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });
  it("a day change leaves no ghosts of the last day's rows (a browser's ResizeObserver reports the kept section too)", async () => {
    installAnim();
    rowBoxes();
    // as in a browser: an observed element is reported once soon after observe()
    vi.stubGlobal("ResizeObserver", class { constructor(private cb: () => void) {} observe() { setTimeout(() => this.cb(), 0); } disconnect() {} });
    plServer();
    const ui = (hash: string) => <V2TestProvider><Plan route={parseMRoute(hash)} /></V2TestProvider>;
    const { container, rerender } = render(ui("#/m/plan"));
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    const placed: Element[] = [];
    const mo = new MutationObserver((rs) => rs.forEach((r) => r.addedNodes.forEach((n) => { if (n instanceof Element && n.hasAttribute("data-ghost")) placed.push(n); })));
    mo.observe(container, { subtree: true, childList: true });
    const open = gate((u) => u.startsWith("/api/day-plans/2026-10-01"));
    rerender(ui("#/m/plan/2026-10-01"));
    await waitFor(() => expect(screen.getByText("更新中…")).toBeInTheDocument());
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });   // the observer's report of the kept section
    open();
    await waitFor(() => expect(container.querySelectorAll(".m-grp>.m-row:not([data-ghost])")).toHaveLength(1));
    mo.disconnect();
    expect(placed).toHaveLength(0);
  });
  it("review L1: the plan sheet opened for another item (a new Seg per item) puts its status thumb in place, no slide", async () => {
    installAnim();
    plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    fireEvent.click(container.querySelectorAll(".m-open")[0]);        // D1: 按 AI
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const spy = animSpy();
    fireEvent.click(container.querySelectorAll(".m-grp>.m-row:not([data-ghost]) .m-open")[2]);   // D3: 部分
    const th = screen.getByRole("dialog").querySelector(".m-seg-thumb");
    expect(th).not.toBeNull();
    expect(spy.mock.contexts.filter((c) => c === th)).toHaveLength(0);
  });

  it("review L4: a toggle whose write fails takes its tick back as soon as the write gives up, not after LIMIT.optimistic", async () => {
    const s = plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    s.failNext((m) => (m === "PATCH" ? ok({ error: "boom" }, 500) : null));
    fireEvent.click(screen.getAllByRole("button", { name: "切换完成" })[1]);
    expect(marks(container)[1]).toBe("[x]");
    await waitFor(() => expect(marks(container)[1]).toBe("[ ]"), { timeout: 2000 });
  });
  it("review L4: a second tap while the first write is in flight (dropped by the queue) keeps the first tap's tick", async () => {
    const s = plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    s.failNext((m) => (m === "PATCH" ? new Promise<Response>(() => {}) : null));
    const box = () => screen.getAllByRole("button", { name: "切换完成" })[1];
    fireEvent.click(box());
    await waitFor(() => expect(s.calls.filter((c) => c.method === "PATCH")).toHaveLength(1));
    fireEvent.click(box());                                             // the queue answers undefined at once: dropped
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(marks(container)[1]).toBe("[x]");
  });
  it("re-check LOW: a dropped tap in between does not take the first tap's fast revert away", async () => {
    const s = plServer();
    const { container } = page();
    await waitFor(() => expect(rows(container)).toHaveLength(3));
    let fail!: () => void;
    s.failNext((m) => (m === "PATCH" ? new Promise<Response>((r) => { fail = () => r(ok({ error: "boom" }, 500)); }) : null));
    const box = () => screen.getAllByRole("button", { name: "切换完成" })[1];
    fireEvent.click(box());
    await waitFor(() => expect(s.calls.filter((c) => c.method === "PATCH")).toHaveLength(1));
    fireEvent.click(box());                                             // dropped by the queue (not the tick's owner)
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(marks(container)[1]).toBe("[x]");
    fail();
    await waitFor(() => expect(marks(container)[1]).toBe("[ ]"), { timeout: 2000 });
  });
});
