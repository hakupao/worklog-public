import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as LedMod from "../../src/ui/Led";
import { OvLedProvider } from "../../src/ui/ov/led";
import { FigStrip, OvBtn, OvHead } from "../../src/ui/ov/parts";
import { applyWorld, resetWorldStore } from "../../src/world/store";
import { V2TestProvider } from "../helpers";

// jsdom has no canvas 2D: answer null quietly (as Led.test does)
beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null); });
afterEach(() => { vi.restoreAllMocks(); resetWorldStore(); });

describe("overlay parts", () => {
  it("OvBtn primary has class p, danger has class danger", () => {
    const { getByText } = render(<V2TestProvider><OvBtn kind="primary" onClick={() => {}}>创建</OvBtn><OvBtn kind="danger" onClick={() => {}}>删除</OvBtn></V2TestProvider>);
    expect(getByText("创建").closest("button")!.className).toMatch(/\bov-btn\b.*\bp\b/);
    expect(getByText("删除").closest("button")!.classList.contains("danger")).toBe(true);
  });
  it("FigStrip renders one cell per figure", () => {
    const { container } = render(<V2TestProvider><FigStrip figs={[{ value: "1:20", label: "时长" }, { value: "12", label: "轮" }, { value: "$0.4", label: "费用" }]} /></V2TestProvider>);
    expect(container.querySelectorAll(".ov-figs > *")).toHaveLength(3);
  });
  it("OvHead shows the [ESC] hint from the strings table", () => {
    const { getByText } = render(<V2TestProvider lang="ja"><OvHead title="x" onClose={() => {}} /></V2TestProvider>);
    expect(getByText("[ESC] 閉じる")).toBeTruthy();
  });
  it("表: the title is ink text, no canvas", () => {
    applyWorld("omote");
    const { container } = render(<V2TestProvider><OvLedProvider><OvHead kicker="TASK" title="新建案件" /></OvLedProvider></V2TestProvider>);
    expect(container.querySelector("canvas")).toBeNull();
    expect(container.querySelector(".ov-hd .ttl")!.textContent).toBe("新建案件");
  });
  it("里 desktop: the title is a Led canvas", async () => {
    applyWorld("ura");
    const { container } = render(<V2TestProvider><OvLedProvider><OvHead title="新建案件" /></OvLedProvider></V2TestProvider>);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(container.querySelector(".ov-hd .ttl canvas")).not.toBeNull();
  });
  it("里 desktop: an action label's LED colour follows the button kind (danger red, primary pale amber, plain default)", () => {
    applyWorld("ura");
    const led = vi.spyOn(LedMod, "Led");
    render(<V2TestProvider><OvLedProvider>
      <OvBtn kind="danger" onClick={() => {}}>删除</OvBtn><OvBtn kind="primary" onClick={() => {}}>创建</OvBtn><OvBtn onClick={() => {}}>取消</OvBtn>
    </OvLedProvider></V2TestProvider>);
    const colorOf = (text: string) => led.mock.calls.find(([p]) => p.text === text)![0].color;
    expect(colorOf("删除")).toBe("#ff8a78");
    expect(colorOf("创建")).toBe("#ffd08a");
    expect(colorOf("取消")).toBeUndefined();
  });
  it("表 without the desktop LED provider (the phone shell): <Lit> is the plain text", () => {
    applyWorld("omote");
    const { container } = render(<V2TestProvider><OvHead kicker="K" title="新建案件" /></V2TestProvider>);
    const ttl = container.querySelector(".ov-hd .ttl")!;
    expect(ttl.childNodes).toHaveLength(1);
    expect(ttl.firstChild!.nodeType).toBe(Node.TEXT_NODE);
    expect(ttl.textContent).toBe("新建案件");
  });
  it("表 with the desktop LED provider: <Lit> is the renderer's ink span (it swaps with the language)", () => {
    applyWorld("omote");
    const { container } = render(<V2TestProvider><OvLedProvider><OvHead title="新建案件" /></OvLedProvider></V2TestProvider>);
    const ttl = container.querySelector(".ov-hd .ttl")!;
    expect(ttl.firstElementChild?.tagName).toBe("SPAN");
    expect(ttl.textContent).toBe("新建案件");
  });
  it("里 without the desktop LED provider (the phone shell): ink only, never a canvas", () => {
    applyWorld("ura");
    const { container } = render(<V2TestProvider><OvHead kicker="K" title="新建案件" /><FigStrip figs={[{ value: "1", label: "a" }]} /></V2TestProvider>);
    expect(container.querySelector("canvas")).toBeNull();
  });
});
