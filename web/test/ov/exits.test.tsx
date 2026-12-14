import { act, fireEvent, render, screen } from "@testing-library/react";
import type { UseQueryResult } from "@tanstack/react-query";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RangeBounds } from "../../src/api/types";
import { TaskForm } from "../../src/components/TaskForm";
import { RangeXlsx } from "../../src/pages/report/RangeXlsx";
import { NotePanel } from "../../src/ui/NotePanel";
import { __resetLayersForTests } from "../../src/ui/ov/layers";
import { applyWorld, resetWorldStore } from "../../src/world/store";
import { V2TestProvider } from "../helpers";

// Callers keep these windows mounted and flip `open`, so the per-world exit plays (T1: 表 260ms, 里 420ms) before
// the window leaves the DOM; the next open starts a fresh body.
const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async () => json([])));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); __resetLayersForTests(); resetWorldStore(); });

const exitsAfter = (ms: number, name: string) => {
  const d = screen.getByRole("dialog", { name });
  expect(d.dataset.ov).toBe("exit");
  act(() => { vi.advanceTimersByTime(ms - 1); });
  expect(screen.queryByRole("dialog", { name })).not.toBeNull();
  act(() => { vi.advanceTimersByTime(1); });
  expect(screen.queryByRole("dialog", { name })).toBeNull();
};

describe("windows that close through their exit frames", () => {
  it("TaskForm (表 260ms); reopened, its fields start fresh", () => {
    applyWorld("omote");
    const ui = (open: boolean) => <V2TestProvider><TaskForm open={open} onCreated={() => {}} onCancel={() => {}} /></V2TestProvider>;
    const { rerender } = render(ui(true));
    fireEvent.change(screen.getByLabelText("案件名"), { target: { value: "typed" } });
    rerender(ui(false));
    exitsAfter(260, "新建案件");
    rerender(ui(true));
    expect(screen.getByLabelText("案件名")).toHaveValue("");
  });
  it("NotePanel (里 420ms)", () => {
    applyWorld("ura");
    const ui = (open: boolean) => <V2TestProvider><NotePanel open={open} onClose={() => {}} /></V2TestProvider>;
    const { rerender } = render(ui(true));
    rerender(ui(false));
    exitsAfter(420, "补记");
  });
  it("RangeXlsx (里 420ms)", () => {
    applyWorld("ura");
    const bounds = { data: { first: "2026-W38", last: "2026-W40" }, isError: false, refetch: async () => ({}) } as unknown as UseQueryResult<RangeBounds>;
    function Page({ open }: { open: boolean }) {
      const key = useRef<HTMLButtonElement>(null);
      return <><button ref={key}>xlsx</button><RangeXlsx open={open} id="rx" bounds={bounds} dlLang="ja" onDownload={() => {}} onClose={() => {}} keyRef={key} /></>;
    }
    const { rerender } = render(<V2TestProvider><Page open /></V2TestProvider>);
    expect(screen.getByLabelText("起始周")).toBeTruthy();
    rerender(<V2TestProvider><Page open={false} /></V2TestProvider>);
    exitsAfter(420, "导出 xlsx");
  });
});
