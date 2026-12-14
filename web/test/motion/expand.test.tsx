import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useExpand } from "../../src/motion/expand";
import { EASE, osReduced, setReducedSource } from "../../src/motion/tokens";
import { PlanPage } from "../../src/pages/PlanPage";
import { J } from "../../src/predict/fixtures";
import { applyWorld } from "../../src/world/store";
import { V2TestProvider } from "../helpers";
import { plServer } from "../pl-serve";

/* useExpand (§9): Element.animate is a stub that records each call; `finished` resolves when the test says so, and
 * cancel() drops the "seen" height a running animation gives its element. Boxes are 40px tall unless seen mid-way. */
type Call = { el: HTMLElement; kf: PropertyIndexedKeyframes; o: KeyframeAnimationOptions; cancel: ReturnType<typeof vi.fn>; done: () => void };
let calls: Call[] = [];
beforeEach(() => {
  calls = [];
  setReducedSource(() => false);
  (Element.prototype as unknown as { animate: unknown }).animate = vi.fn(function (this: HTMLElement, kf: PropertyIndexedKeyframes, o: KeyframeAnimationOptions) {
    let done!: () => void; const finished = new Promise<void>((res) => { done = res; });
    const el = this, cancel = vi.fn(() => { delete el.dataset.seen; });
    calls.push({ el, kf, o, cancel, done });
    return { finished, cancel };
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const h = this instanceof HTMLElement && this.dataset.seen ? Number(this.dataset.seen) : 40;
    return { top: 0, left: 0, width: 200, height: h, bottom: h, right: 200, x: 0, y: 0, toJSON() {} } as DOMRect;
  });
});
afterEach(() => {
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  setReducedSource(osReduced);
});
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

function Box({ open }: { open: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const { mounted } = useExpand(ref, open);
  return mounted ? <div ref={ref} className="ex"><input aria-label="in" /></div> : null;
}
const box = () => document.querySelector<HTMLElement>(".ex");
const on = (el: Element | null) => calls.filter((c) => c.el === el);
/** The box is as tall as its content (the input's data-h, 100 unless set) unless seen mid-way; 0 once detached. */
const tallAsContent = () => vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
  const h = !this.isConnected ? 0 : this instanceof HTMLElement && this.dataset.seen ? Number(this.dataset.seen)
    : this.classList.contains("ex") ? Number(this.querySelector<HTMLElement>("input")!.dataset.h ?? 100) : 40;
  return { top: 0, left: 0, width: 200, height: h, bottom: h, right: 200, x: 0, y: 0, toJSON() {} } as DOMRect;
});

describe("useExpand — height + opacity open (base, out), close (quick, in), then unmount", () => {
  it("open: from 0 to its height with the out curve over base, clipped while it runs", async () => {
    const { rerender } = render(<Box open={false} />);
    expect(box()).toBeNull();
    rerender(<Box open />);
    const [c] = on(box());
    expect(c.kf).toEqual({ height: ["0px", "40px"], opacity: [0, 1] });
    expect(c.o).toMatchObject({ duration: 260, easing: EASE.out });
    expect(box()!.style.overflowY).toBe("clip");
    expect(box()!.style.overflowX).toBe("");                          // N6 review L1: only the vertical axis
    await act(async () => { c.done(); await flush(); });
    expect(box()!.style.overflowY).toBe("");
  });
  it("close: to 0 over quick with the in curve; mounted (and inert) until it finishes, then gone", async () => {
    const { rerender } = render(<Box open={false} />);
    rerender(<Box open />);
    calls = [];
    rerender(<Box open={false} />);
    const el = box()!;
    const [c] = on(el);
    expect(c.kf).toEqual({ height: ["40px", "0px"], opacity: [1, 0] });
    expect(c.o).toMatchObject({ duration: 180, easing: EASE.in, fill: "forwards" });
    expect(el.hasAttribute("inert")).toBe(true);
    await act(async () => { c.done(); await flush(); });
    expect(box()).toBeNull();
  });
  it("re-opened while closing: the close is cancelled and the open starts from the height seen", async () => {
    const { rerender } = render(<Box open={false} />);
    rerender(<Box open />);
    rerender(<Box open={false} />);
    const el = box()!, close = on(el).at(-1)!;
    el.dataset.seen = "15";
    calls = [];
    rerender(<Box open />);
    expect(close.cancel).toHaveBeenCalled();
    expect(on(el)[0].kf.height).toEqual(["15px", "40px"]);
    expect(el.hasAttribute("inert")).toBe(false);
    await act(async () => { close.done(); await flush(); });     // the cancelled close never unmounts it
    expect(box()).not.toBeNull();
  });
  it("N6 item 2: content that grows mid-open ends with a tap tween from the height reached to the new one, still clipped", async () => {
    tallAsContent();
    const { rerender } = render(<Box open={false} />);
    rerender(<Box open />);
    const el = box()!, first = on(el)[0];
    expect(first.kf.height).toEqual(["0px", "100px"]);
    el.querySelector("input")!.dataset.h = "160";                     // the list landed mid-way
    await act(async () => { first.done(); await flush(); });
    const fix = on(el).at(-1)!;
    expect(fix).not.toBe(first);
    expect(fix.kf).toEqual({ height: ["100px", "160px"] });
    expect(fix.o).toMatchObject({ duration: 120, easing: EASE.out });
    expect(el.style.overflowY).toBe("clip");                           // still clipped until the tween ends
    await act(async () => { fix.done(); await flush(); });
    expect(on(el)).toHaveLength(2);                                   // no further tween: it reached the content
    expect(el.style.overflowY).toBe("");
  });
  it("N6 review L3: reduced motion switched on mid-open: no end tween, the box is left at its new height", async () => {
    tallAsContent();
    const { rerender } = render(<Box open={false} />);
    rerender(<Box open />);
    const el = box()!, first = on(el)[0];
    el.querySelector("input")!.dataset.h = "160";
    setReducedSource(() => true);
    await act(async () => { first.done(); await flush(); });
    expect(on(el)).toHaveLength(1);
    expect(el.style.overflowY).toBe("");
  });
  it("N6 item 2: a close during that end tween cancels it and folds from the height seen", async () => {
    tallAsContent();
    const { rerender } = render(<Box open={false} />);
    rerender(<Box open />);
    const el = box()!, input = el.querySelector("input")!;
    input.dataset.h = "160";
    await act(async () => { on(el)[0].done(); await flush(); });
    const fix = on(el).at(-1)!;
    expect(fix.kf).toEqual({ height: ["100px", "160px"] });
    el.dataset.seen = "130";
    rerender(<Box open={false} />);
    expect(fix.cancel).toHaveBeenCalled();
    const close = on(el).at(-1)!;
    expect(close.kf).toEqual({ height: ["130px", "0px"], opacity: [1, 0] });
    await act(async () => { fix.done(); await flush(); });            // the cancelled tween never restores or unmounts
    expect(el.style.overflowY).toBe("clip");
    await act(async () => { close.done(); await flush(); });
    expect(box()).toBeNull();
  });
  it("N6 item 2: removed before its open ends: no end tween on the detached box", async () => {
    tallAsContent();
    const { rerender } = render(<div><Box open={false} /></div>);
    rerender(<div><Box open /></div>);
    const el = box()!, first = on(el)[0];
    rerender(<div />);
    expect(el.isConnected).toBe(false);
    await act(async () => { first.done(); await flush(); });
    expect(on(el)).toHaveLength(1);
  });
  it("mounted open from the start: no animation", () => {
    render(<Box open />);
    expect(box()).not.toBeNull();
    expect(calls).toHaveLength(0);
  });
  it("reduced motion: in and out at once", () => {
    setReducedSource(() => true);
    const { rerender } = render(<Box open={false} />);
    rerender(<Box open />);
    expect(box()).not.toBeNull();
    rerender(<Box open={false} />);
    expect(box()).toBeNull();
    expect(calls).toHaveLength(0);
  });
  it("an input inside keeps focus while the box opens", () => {
    const { rerender } = render(<Box open={false} />);
    rerender(<Box open />);
    const i = screen.getByRole("textbox", { name: "in" });
    i.focus();
    rerender(<Box open />);
    expect(document.activeElement).toBe(i);
  });
});

describe("计划 · 已完成 / 已放弃 expands and collapses (§9)", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(J("2026-10-02 14:20"))); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); applyWorld("ura"); window.location.hash = ""; });
  it("the closed list opens over base and closes over quick, then leaves", async () => {
    plServer();
    window.location.hash = "#/v2/plan";
    const { container } = render(<V2TestProvider><PlanPage /></V2TestProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "查看已完成 / 已放弃 1" }));
    await waitFor(() => expect(container.querySelector(".closed .ttrow")).not.toBeNull());
    const wrap = container.querySelector(".closed")!.parentElement!;
    expect(on(wrap).some((c) => c.o.duration === 260 && (c.kf.height as string[])[0] === "0px")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "收起已完成 / 已放弃" }));
    const close = on(wrap).find((c) => c.o.duration === 180)!;
    expect(close.kf.height).toEqual(["40px", "0px"]);
    expect(container.querySelector(".closed")).not.toBeNull();
    await act(async () => { close.done(); await flush(); });
    expect(container.querySelector(".closed")).toBeNull();
  });
  it("＋ 新增条目 opens its row the same way and Esc folds it away", async () => {
    plServer();
    window.location.hash = "#/v2/plan";
    const { container } = render(<V2TestProvider><PlanPage /></V2TestProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "＋ 新增条目" }));
    const wrap = container.querySelector(".newrow")!.parentElement!;
    expect(on(wrap)[0].kf.height).toEqual(["0px", "40px"]);
    const input = screen.getByRole("textbox", { name: "条目内容（回车添加，Esc 取消）" });
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: "Escape" });
    const close = on(wrap).find((c) => c.o.duration === 180)!;
    await act(async () => { close.done(); await flush(); });
    expect(container.querySelector(".newrow")).toBeNull();
  });
});
