import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastHost } from "../src/components/Toast";
import { TimelinePage } from "../src/pages/TimelinePage";
import { J } from "../src/predict/fixtures";
import { pickOption, V2TestProvider } from "./helpers";
import { note } from "./tl-fixtures";
import { tlServer } from "./tl-serve";

const page = (hash: string) => { window.location.hash = hash; return render(<V2TestProvider><TimelinePage /><ToastHost /></V2TestProvider>); };
const drawer = () => document.querySelector<HTMLElement>(".ov-drawer")!;
/** Open = presence enter / open (the `.on` flag went in overlays Task 4; an exiting drawer is closed). */
const isOpen = () => ["enter", "open"].includes(drawer().dataset.ov ?? "");
const edit = (label: string) => fireEvent.click(drawer().querySelector<HTMLElement>(`[role="button"][aria-label^="${label}："]`)!);

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(J("2026-10-02 14:20"))); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); window.location.hash = ""; });

describe("NoteDrawer", () => {
  it("opens on ?n=: its day, time, text, minutes; the text saves trimmed and refuses empty", async () => {
    const api = tlServer();
    page("#/v2/timeline/2026-W40?n=n1");
    await waitFor(() => expect(isOpen()).toBe(true));
    expect(drawer().querySelector(".dw-when")!.textContent).toContain("10/2（五）12:00");
    expect(drawer().textContent).toContain("打ち合わせ");
    expect(drawer().textContent).toContain("0:30");
    edit("内容");
    fireEvent.change(drawer().querySelector("textarea")!, { target: { value: "" } });
    fireEvent.keyDown(drawer().querySelector("textarea")!, { key: "Enter" });
    await waitFor(() => expect(document.querySelector(".ov-toast")?.textContent).toContain("内容不能为空"));
    expect(api.calls).toEqual([]);
    if (!drawer().querySelector("textarea")) edit("内容");
    fireEvent.change(drawer().querySelector("textarea")!, { target: { value: " 定例 " } });
    fireEvent.keyDown(drawer().querySelector("textarea")!, { key: "Enter" });
    await waitFor(() => expect(api.calls[0]).toMatchObject({ method: "PATCH", url: "/api/notes/n1", body: { text: "定例" } }));
  });
  it("a linked note: the header has the L badge and the code, the current 案件 chip a small badge", async () => {
    tlServer({ notes: [note("n1", "2026-10-02T12:00:00", { task_id: "A", text: "打ち合わせ" })] });
    page("#/v2/timeline/2026-W40?n=n1");
    const head = await waitFor(() => { const h = drawer().querySelector<HTMLElement>(".dw-sub"); if (!h) throw new Error("no header"); return h; });
    expect((await within(head).findByRole("img", { name: "A" })).getAttribute("height")).toBe("56");
    expect(head.querySelector(".code")!.textContent).toBe("A");
    expect((await within(drawer().querySelector<HTMLElement>(".ov-rows .cur")!).findByRole("img", { name: "A" })).getAttribute("height")).toBe("16");
  });
  it("用时: hours in, minutes out; 清除用时 sends null", async () => {
    const api = tlServer();
    page("#/v2/timeline/2026-W40?n=n1");
    await waitFor(() => expect(isOpen()).toBe(true));
    edit("用时");
    fireEvent.change(drawer().querySelector("input")!, { target: { value: "2" } });
    fireEvent.keyDown(drawer().querySelector("input")!, { key: "Enter" });
    await waitFor(() => expect(api.calls[0]).toMatchObject({ body: { minutes: 120 } }));
    await waitFor(() => expect(drawer().textContent).toContain("2:00"));
    edit("用时");
    fireEvent.click(screen.getByRole("button", { name: "清除用时" }));
    await waitFor(() => expect(api.calls[1]).toMatchObject({ body: { minutes: null } }));
  });
  it("案件: the picker links it", async () => {
    const api = tlServer();
    page("#/v2/timeline/2026-W40?n=n1");
    fireEvent.click(await screen.findByRole("button", { name: "选择案件…" }));
    pickOption(drawer().querySelector<HTMLElement>("[role=combobox]")!, "B beta 調査");
    await waitFor(() => expect(api.calls[0]).toMatchObject({ url: "/api/notes/n1", body: { task_id: "B" } }));
  });
  it("delete asks first, then deletes and closes", async () => {
    const api = tlServer();
    page("#/v2/timeline/2026-W40?n=n1");
    fireEvent.click(await screen.findByRole("button", { name: "删除这条补记" }));
    expect(drawer().querySelector("[role=alertdialog]")).toBeNull();            // the shared Confirm, above the drawer
    expect(screen.getByRole("alertdialog").textContent).toContain("删除后无法恢复");
    expect(api.calls).toEqual([]);
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "删除这条补记" }));
    await waitFor(() => expect(api.calls[0]).toMatchObject({ method: "DELETE" }));
    await waitFor(() => expect(window.location.hash).toBe("#/v2/timeline/2026-W40"));
    expect(api.db.notes).toEqual([]);
  });
  it("the delete confirm takes focus on 取消; Esc cancels the confirm, not the drawer", async () => {
    tlServer();
    page("#/v2/timeline/2026-W40?n=n1");
    fireEvent.click(await screen.findByRole("button", { name: "删除这条补记" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "取消" }));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("button", { name: "取消" })).toBeNull());
    expect(isOpen()).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "删除这条补记" }));
  });
});


describe("NoteDrawer — input polish", () => {
  it("shows 润 after a polished text; no mark without meta", async () => {
    const api = tlServer();
    Object.assign(api.db.notes.find((n) => n.id === "n1")!, { _polish: { text: { raw: "うちあわせ", pinned: false } } });
    const a = page("#/v2/timeline/2026-W40?n=n1");
    await waitFor(() => expect(isOpen()).toBe(true));
    expect(drawer().querySelector<HTMLElement>('button[aria-label="已润色"]')).toBeTruthy();
    a.unmount();
    delete (api.db.notes.find((n) => n.id === "n1") as { _polish?: unknown })._polish;
    page("#/v2/timeline/2026-W40?n=n1");
    await waitFor(() => expect(isOpen()).toBe(true));
    expect(drawer().textContent).toContain("打ち合わせ");
    expect(drawer().querySelector('button[aria-label="已润色"]')).toBeNull();
  });
});

describe("NoteDrawer on the B grammar (overlays Task 3)", () => {
  it("head kicker NOTE · short id; 用时 / 关联案件 as ruled rows; delete in the action bar", async () => {
    tlServer();
    page("#/v2/timeline/2026-W40?n=n1");
    await waitFor(() => expect(isOpen()).toBe(true));
    expect(drawer().querySelector(".ov-hd .k")!.textContent).toBe("NOTE · n1");
    expect(drawer().querySelector(".ov-hd .ttl")!.textContent).toBe("补记");
    expect([...drawer().querySelectorAll(".ov-rows .ov-row .lb")].map((l) => l.textContent)).toEqual(["用时", "关联案件", "ID"]);
    expect(drawer().querySelector(".ov-rows .ov-row:last-child .v .mono")!.textContent).toBe("n1");
    const del = within(drawer().querySelector<HTMLElement>(".ov-bar")!).getByRole("button", { name: "删除这条补记" });
    expect(del.classList.contains("ov-btn")).toBe(true);
    expect(del.classList.contains("danger")).toBe(true);   // the idle trigger keeps its warning look
  });
});
