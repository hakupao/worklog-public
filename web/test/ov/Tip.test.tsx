import { act, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OvLedProvider } from "../../src/ui/ov/led";
import { Tip, TipK, type TipState } from "../../src/ui/Tip";
import { applyWorld, resetWorldStore } from "../../src/world/store";
import { tooltipOf } from "../../src/pages/stats/viz/echarts-theme";
import { V2TestProvider } from "../helpers";

const css = readFileSync("src/styles/v2.css", "utf8");
// jsdom has no canvas 2D: answer null quietly (as Led.test does)
beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null); });
afterEach(() => { vi.restoreAllMocks(); resetWorldStore(); });
const body = (m: string) => <><div className="h">Weekly KPI</div><TipK>10/13 · {m} · {87}</TipK><div className="s">summary</div></>;

describe("Tip — the B grammar (Task 9)", () => {
  it("is an .ov-tip with no glass class", () => {
    render(<V2TestProvider><Tip tip={{ x: 10, y: 10, body: <div className="h">x</div> }} /></V2TestProvider>);
    const el = document.querySelector("[role=tooltip]")!;
    expect(el.classList.contains("ov-tip")).toBe(true);
    expect(el.classList.contains("lg2")).toBe(false);
    expect(el.classList.contains("on")).toBe(true);
  });
  it("v2.css: no glass tooltip, and the sample tag is not the old #ffd08a", () => {
    expect(css).not.toMatch(/\.tip\.lg2/);
    const smp = css.split("\n").find((l) => l.includes(".smp{"))!;
    expect(smp).toBeTruthy();
    expect(smp).not.toContain("#ffd08a");
    expect(css).toMatch(/\.ov-tip-host\{[^}]*z-index:var\(--z-tip\)/);
  });
  it("里 desktop: the kicker line (.m) is LED, the heading and body stay type; one tip element across hovers (spec §2.6)", async () => {
    applyWorld("ura");
    const { rerender } = render(<V2TestProvider><OvLedProvider><Tip tip={{ x: 10, y: 10, body: body("MAC") }} /></OvLedProvider></V2TestProvider>);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const el = document.querySelector("[role=tooltip]")!, cv = el.querySelector(".m canvas");
    expect(cv).not.toBeNull();
    expect(el.querySelector(".h canvas")).toBeNull();
    expect(el.querySelector(".s canvas")).toBeNull();
    rerender(<V2TestProvider><OvLedProvider><Tip tip={{ x: 40, y: 10, body: body("WIN") }} /></OvLedProvider></V2TestProvider>);
    expect(document.querySelector("[role=tooltip]")).toBe(el);
    expect(el.querySelector(".m canvas")).toBe(cv);   // the same board, re-set — not a new canvas per hover
  });
  it("表, and 里 without the desktop provider: the kicker is its own text, no canvas", () => {
    applyWorld("omote");
    render(<V2TestProvider><OvLedProvider><Tip tip={{ x: 10, y: 10, body: body("MAC") }} /></OvLedProvider></V2TestProvider>);
    expect(document.querySelector("[role=tooltip] canvas")).toBeNull();
    expect(document.querySelector("[role=tooltip] .m")!.textContent).toBe("10/13 · MAC · 87");
  });
  it("v2.css: the tip title line (.h) is bold proportional in both worlds — never the mono family (spec §2.6, mockup ⑤)", () => {
    const h = css.split("\n").filter((l) => /\.ov-tip \.h[{,]/.test(l));
    expect(h.length).toBeGreaterThan(0);
    for (const l of h) expect(l).not.toContain("--ov-mono");
    expect(h.join("\n")).toMatch(/font:600 [^;]*var\(--zh\)/);
  });
  it("v2.css: the code pill never breaks inside the tip head", () => {
    expect(css).toMatch(/\.ov-tip \.code\{[^}]*white-space:nowrap/);
    expect(css).toMatch(/\.ov-tip \.code\{[^}]*flex:none/);
  });
  it("tooltipOf: the 里 tip body is proportional, not the pixel font — only the kicker line is LED (spec §2.6)", () => {
    for (const w of ["ura", "omote"] as const) {
      const ff = String((tooltipOf(w).textStyle as { fontFamily?: string }).fontFamily ?? "");
      expect(ff).not.toMatch(/fp12|monospace/);   // fp12-* = the LED pixel cuts (echarts-theme PX)
    }
    expect(String((tooltipOf("ura").textStyle as { fontFamily?: string }).fontFamily)).toMatch(/sans-serif/);
  });
  it("tooltipOf: 里 #07080a, 表 #fbfbfa", () => {
    expect(tooltipOf("ura").backgroundColor).toBe("#07080a");
    expect(tooltipOf("omote").backgroundColor).toBe("#fbfbfa");
  });
  it("tooltipOf: confined to the chart box in both worlds, so a narrow panel never pushes the tip off screen", () => {
    expect(tooltipOf("ura").confine).toBe(true);
    expect(tooltipOf("omote").confine).toBe(true);
  });
  it("slides (sl) only while already showing or within 120ms of hiding; a first show never slides (T1)", () => {
    vi.useFakeTimers({ toFake: ["performance", "setTimeout"] });
    try {
      const el = () => document.querySelector("[role=tooltip]")!;
      const ui = (tip: TipState | null) => <V2TestProvider><Tip tip={tip} /></V2TestProvider>;
      const at = (x: number) => ({ x, y: 10, body: <div className="h">x</div> });
      const { rerender } = render(ui(at(10)));
      expect(el().classList.contains("sl")).toBe(false);          // first show
      rerender(ui(at(60)));
      expect(el().classList.contains("sl")).toBe(true);           // moving while shown
      rerender(ui(null));
      vi.advanceTimersByTime(80);
      rerender(ui(at(90)));
      expect(el().classList.contains("sl")).toBe(true);           // back within 120ms of hiding
      rerender(ui(null));
      vi.advanceTimersByTime(200);
      rerender(ui(at(10)));
      expect(el().classList.contains("sl")).toBe(false);          // a fresh show
    } finally { vi.useRealTimers(); }
  });
});
