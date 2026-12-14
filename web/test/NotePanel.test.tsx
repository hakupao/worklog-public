import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotePanel } from "../src/ui/NotePanel";
import { __resetLayersForTests, isTopLayer } from "../src/ui/ov/layers";
import { resetWorldStore } from "../src/world/store";
import { pickOption, V2TestProvider } from "./helpers";

const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
beforeEach(() => {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("fetch", vi.fn(async (u: string) => (String(u).includes("/api/tasks") || String(u).includes("/api/requesters") ? json([]) : json({}))));
});
afterEach(() => { vi.unstubAllGlobals(); __resetLayersForTests(); resetWorldStore(); document.getElementById("dock")?.remove(); });

const panel = () => screen.getByRole("dialog", { name: "补记" });

describe("NotePanel (the dock's 补记) on the B grammar", () => {
  it("a non-modal B window, no glass, no scrim; anchored over the dock; B rows for the form", () => {
    const dock = document.createElement("nav"); dock.id = "dock"; document.body.appendChild(dock);
    dock.getBoundingClientRect = () => ({ left: 400, right: 700, top: 880, bottom: 934, width: 300, height: 54, x: 400, y: 880, toJSON() {} }) as DOMRect;
    render(<V2TestProvider><NotePanel onClose={() => {}} /></V2TestProvider>);
    const p = panel();
    expect(p.classList.contains("ov-win")).toBe(true);
    expect(p.classList.contains("lg2")).toBe(false);
    expect(p.getAttribute("aria-modal")).toBeNull();
    expect(p.dataset.at).toBe("anchor");
    expect(document.querySelector(".ov-layer > .ov-scrim")).toBeNull();
    expect([...p.querySelectorAll(".ov-row .lb")].map((l) => l.textContent)).toEqual(["日期", "内容", "用时", "案件"]);
    expect(document.activeElement).toBe(within(p).getByLabelText("内容"));
  });

  it("TaskForm from the TaskSelect inside it: portalled to <body> (not clipped by the panel), the top layer; Esc closes only the form", async () => {
    const onClose = vi.fn();
    render(<V2TestProvider><NotePanel onClose={onClose} /></V2TestProvider>);
    const select = within(panel()).getByRole("combobox", { name: "案件" });
    pickOption(select, "＋ 新建案件…");
    const form = await screen.findByRole("dialog", { name: "新建案件" });
    expect(form.closest(".v2-note")).toBeNull();
    expect(form.parentElement!.parentElement).toBe(document.body);
    expect(isTopLayer(form)).toBe(true);
    await act(async () => { fireEvent.keyDown(within(form).getByLabelText("案件名"), { key: "Escape" }); });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "新建案件" })).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(panel()).toBeTruthy();
    expect(isTopLayer(panel())).toBe(true);
  });

  it("the form's group name and placeholders follow the interface language", () => {
    render(<V2TestProvider lang="en"><NotePanel onClose={() => {}} /></V2TestProvider>);
    const p = screen.getByRole("dialog", { name: "Add note" });
    expect(within(p).getByRole("group", { name: "Add note" })).toBeTruthy();
    expect(within(p).getByLabelText("Text").getAttribute("placeholder")).toBe("What you did");
    expect(within(p).getByLabelText("Hours").getAttribute("placeholder")).toBe("Hours (optional)");
  });

  it("Esc inside the panel closes it", () => {
    const onClose = vi.fn();
    render(<V2TestProvider><NotePanel onClose={onClose} /></V2TestProvider>);
    fireEvent.keyDown(within(panel()).getByLabelText("内容"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
