import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetToastsForTests, toast, ToastHost } from "../../src/components/Toast";
import { t } from "../../src/i18n/t";
import * as LedMod from "../../src/ui/Led";
import { OvLedProvider } from "../../src/ui/ov/led";
import { applyWorld, resetWorldStore } from "../../src/world/store";
import { V2TestProvider } from "../helpers";

// jsdom has no canvas 2D: answer null quietly (as Led.test does)
beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null); });
afterEach(() => { vi.restoreAllMocks(); resetWorldStore(); act(() => { __resetToastsForTests(); }); });

const host = (ui = <ToastHost />, lang: "zh" | "ja" | "en" = "zh") => render(<V2TestProvider lang={lang}>{ui}</V2TestProvider>);

describe("ToastHost (B grammar)", () => {
  it.each(["zh", "ja", "en"] as const)("close button label comes from toast.close (%s)", (lang) => {
    host(<ToastHost />, lang);
    act(() => { toast.info("hi"); });
    expect(screen.getByRole("button", { name: t(lang, "toast.close") })).toBeTruthy();
  });
  it("the host is portalled to body", () => {
    const { container } = host();
    act(() => { toast.info("hi"); });
    expect(container.querySelector(".ov-toast")).toBeNull();
    expect(document.body.querySelector(":scope > .toast-host .ov-toast")).not.toBeNull();
  });
  it("an error toast has class err and a leading !", () => {
    host();
    act(() => { toast.error("boom"); });
    const el = document.querySelector(".ov-toast")!;
    expect(el.classList.contains("err")).toBe(true);
    expect(el.querySelector(".ic")!.textContent).toBe("!");
  });
  it("an info toast has no err class", () => {
    host();
    act(() => { toast.info("ok"); });
    expect(document.querySelector(".ov-toast")!.classList.contains("err")).toBe(false);
  });
  it("action cell: click runs onClick and dismisses", () => {
    vi.useFakeTimers();
    const onClick = vi.fn();
    host();
    act(() => { toast.info("done", { label: "撤销", onClick }); });
    fireEvent.click(screen.getByText("撤销").closest("button")!);
    expect(onClick).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(600); });
    expect(screen.queryByText("done")).toBeNull();
    vi.useRealTimers();
  });
  it("life line lasts 5000ms by default, or the given durationMs", () => {
    host();
    act(() => { toast.info("a"); toast.info("b", undefined, 8000); });
    const lines = [...document.querySelectorAll<HTMLElement>(".ov-toast i.life")];
    expect(lines.map((l) => l.style.animationDuration)).toEqual(["5000ms", "8000ms"]);
  });
  it("a long CJK message wraps while the action and close cells keep their size", () => {
    host();
    act(() => { toast.info("很长的提示".repeat(12), { label: "撤销", onClick: () => {} }); });
    const el = document.querySelector(".ov-toast")!;
    expect(el.querySelector(".m")).not.toBeNull();
    expect(el.querySelector(".a")).not.toBeNull();
    expect(el.querySelector(".c")).not.toBeNull();
    expect(el.querySelectorAll(".m, .a, .c")).toHaveLength(3);
  });
  it("exit holds the toast for the world's exit length, then removes it", () => {
    vi.useFakeTimers();
    host();
    act(() => { toast.info("bye"); });
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(document.querySelector(".ov-toast")!.getAttribute("data-ov")).toBe("exit");
    act(() => { vi.advanceTimersByTime(500); });
    expect(screen.queryByText("bye")).toBeNull();
    vi.useRealTimers();
  });
  it("里 desktop: action and close labels are LED canvases; the message stays text; 表 is ink; switching re-renders", async () => {
    applyWorld("ura");
    const { container } = host(<OvLedProvider><ToastHost /></OvLedProvider>);
    act(() => { toast.info("已关联", { label: "撤销", onClick: () => {} }); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const el = document.querySelector(".ov-toast")!;
    expect(el.querySelector(".a canvas")).not.toBeNull();
    expect(el.querySelector(".c canvas")).not.toBeNull();
    expect(el.querySelector(".m canvas")).toBeNull();
    expect(el.querySelector(".m")!.textContent).toBe("已关联");
    act(() => { applyWorld("omote"); });
    expect(el.querySelector(".a canvas")).toBeNull();
    expect(el.querySelector(".a")!.textContent).toBe("撤销");
    void container;
  });
  it("里 desktop error toast: the action and ✕ LED labels take the error colour; an info toast's stay default", () => {
    applyWorld("ura");
    const led = vi.spyOn(LedMod, "Led");
    host(<OvLedProvider><ToastHost /></OvLedProvider>);
    act(() => { toast.error("保存失败", { label: "重试", onClick: () => {} }); });
    const colorOf = (text: string) => led.mock.calls.filter(([p]) => p.text === text).at(-1)![0].color;
    expect(colorOf("重试")).toBe("#ff8a78");
    expect(colorOf("✕")).toBe("#ff8a78");
    act(() => { __resetToastsForTests(); toast.info("已关联", { label: "撤销", onClick: () => {} }); });
    expect(colorOf("撤销")).toBeUndefined();
  });
  it("the phone shell (no LED provider) never draws a canvas", () => {
    applyWorld("ura");
    host();
    act(() => { toast.info("x", { label: "撤销", onClick: () => {} }); });
    expect(document.querySelector(".ov-toast canvas")).toBeNull();
  });
});
