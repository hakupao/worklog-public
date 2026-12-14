import { act, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __layersForTests, __resetLayersForTests, pushLayer } from "../../src/ui/ov/layers";
import { Listbox } from "../../src/ui/ov/Listbox";
import { Window } from "../../src/ui/ov/Window";
import { applyWorld, resetWorldStore } from "../../src/world/store";
import { V2TestProvider } from "../helpers";

// reduced motion: no exit hold, so a close unmounts at once and focus return is observable without timers
beforeEach(() => vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {} })));
afterEach(() => { vi.unstubAllGlobals(); __resetLayersForTests(); resetWorldStore(); });

function Harness({ second = false, initial = false }: { second?: boolean; initial?: boolean }) {
  const [open, setOpen] = useState(false), [open2, setOpen2] = useState(false);
  return (
    <V2TestProvider>
      <button onClick={() => setOpen(true)}>opener</button>
      <Window open={open} onClose={() => setOpen(false)} label="甲" title="新建案件"
        initialFocus={initial ? () => document.getElementById("f2") : undefined}>
        <input id="f1" aria-label="f1" /><input id="f2" aria-label="f2" />
        {second && <button onClick={() => setOpen2(true)}>more</button>}
      </Window>
      <Window open={open2} onClose={() => setOpen2(false)} label="乙"><button>ok</button></Window>
    </V2TestProvider>
  );
}

describe("<Window>", () => {
  it("renders a labelled modal dialog in document.body", () => {
    render(<Harness />);
    fireEvent.click(screen.getByText("opener"));
    const d = screen.getByRole("dialog", { name: "甲" });
    expect(d.getAttribute("aria-modal")).toBe("true");
    expect(d.parentElement!.parentElement).toBe(document.body);   // portalled: .ov-layer → body
    expect(d.classList.contains("ov-win")).toBe(true);
  });
  it("Esc closes the top window only; the lower one ignores it", () => {
    render(<Harness second />);
    fireEvent.click(screen.getByText("opener"));
    fireEvent.click(screen.getByText("more"));
    const lower = screen.getByRole("dialog", { name: "甲" });
    fireEvent.keyDown(lower, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "甲" })).not.toBeNull();
    fireEvent.keyDown(screen.getByRole("dialog", { name: "乙" }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "乙" })).toBeNull();
    fireEvent.keyDown(lower, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "甲" })).toBeNull();
  });
  it("an Esc that ends an IME composition does not close", () => {
    render(<Harness />);
    fireEvent.click(screen.getByText("opener"));
    fireEvent.keyDown(screen.getByLabelText("f1"), { key: "Escape", isComposing: true });
    expect(screen.queryByRole("dialog")).not.toBeNull();
  });
  it("Tab cycles inside: last → first (the head's close), Shift+Tab first → last", () => {
    render(<Harness />);
    fireEvent.click(screen.getByText("opener"));
    const first = screen.getByRole("button", { name: /ESC/ }), last = screen.getByLabelText("f2");
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });
  it("focus goes into the window on open and back to the opener on close", async () => {
    render(<Harness />);
    const opener = screen.getByText("opener");
    opener.focus();
    fireEvent.click(opener);
    const d = screen.getByRole("dialog");
    expect(d.contains(document.activeElement)).toBe(true);
    await act(async () => { fireEvent.keyDown(d, { key: "Escape" }); });
    expect(document.activeElement).toBe(opener);
  });
  it("initialFocus is honoured", () => {
    render(<Harness initial />);
    fireEvent.click(screen.getByText("opener"));
    expect(document.activeElement).toBe(screen.getByLabelText("f2"));
  });
  it("the scrim closes; scrim={false} renders none", () => {
    const close = vi.fn();
    const { rerender } = render(<V2TestProvider><Window open onClose={close} label="x"><p>b</p></Window></V2TestProvider>);
    fireEvent.click(document.querySelector(".ov-scrim")!);
    expect(close).toHaveBeenCalledTimes(1);
    rerender(<V2TestProvider><Window open onClose={close} label="x" scrim={false}><p>b</p></Window></V2TestProvider>);
    expect(document.querySelector(".ov-scrim")).toBeNull();
  });
});

// ---- fix round 1 ----
const motionOk = () => vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }));
function Ctl({ open, open2 = false, modal, onOutside, anchor, onClose = () => {} }: {
  open: boolean; open2?: boolean; modal?: boolean; onOutside?: () => void; anchor?: DOMRect | null; onClose?: () => void;
}) {
  return (
    <V2TestProvider>
      <button>opener</button><button>elsewhere</button>
      <Window open={open} onClose={onClose} label="A" modal={modal} onOutside={onOutside} anchor={anchor}><input aria-label="a1" /></Window>
      <Window open={open2} onClose={() => {}} label="B"><input aria-label="b1" /></Window>
    </V2TestProvider>
  );
}

describe("<Window> exit follows the world", () => {
  beforeEach(() => { motionOk(); vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); document.documentElement.classList.remove("m"); delete document.documentElement.dataset.mTheme; });
  const holds = (ms: number) => {
    const { rerender } = render(<Ctl open />);
    act(() => { vi.advanceTimersByTime(50); });
    rerender(<Ctl open={false} />);
    act(() => { vi.advanceTimersByTime(ms - 1); });
    expect(screen.queryByRole("dialog", { hidden: true })).not.toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
  };
  it("desktop 表: 260ms", () => { applyWorld("omote"); holds(260); });
  it("desktop 里: 420ms", () => { applyWorld("ura"); holds(420); });
  it("phone light: 260ms even when the world store says 里 (the phone's world is its theme)", () => {
    applyWorld("ura");
    document.documentElement.classList.add("m");
    document.documentElement.dataset.mTheme = "light";
    holds(260);
  });
  it("phone dark: 420ms", () => {
    applyWorld("omote");
    document.documentElement.classList.add("m");
    document.documentElement.dataset.mTheme = "dark";
    holds(420);
  });
});

describe("<Window> anchored placement", () => {
  const W = Object.getOwnPropertyDescriptor(window, "innerWidth")!, H = Object.getOwnPropertyDescriptor(window, "innerHeight")!;
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) { return this.classList.contains("ov-win") ? 500 : 0; });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) { return this.classList.contains("ov-win") ? 300 : 0; });
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 800 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 600 });
  });
  afterEach(() => { Object.defineProperty(window, "innerWidth", W); Object.defineProperty(window, "innerHeight", H); });
  const rect = (left: number, top: number) => ({ left, top, bottom: top + 20, right: left + 20, width: 20, height: 20, x: left, y: top }) as DOMRect;
  it("neither below nor above fits: clamped into the viewport; sides clamped by the measured width", () => {
    render(<Ctl open anchor={rect(700, 280)} />);
    const d = screen.getByRole("dialog");
    expect(d.style.top).toBe("92px");      // 600 - 500 - 8
    expect(d.style.left).toBe("492px");    // 800 - 300 (measured, not the 440 prop) - 8
  });
  it("an anchor below the viewport (an auto-hidden dock): flipped above, but never past the bottom edge", () => {
    render(<Ctl open anchor={rect(10, 700)} />);
    expect(screen.getByRole("dialog").style.top).toBe("92px");   // 700 - 4 - 500 = 196 would end at 696 > 600: 600 - 500 - 8
  });
  it("re-places on a viewport resize", () => {
    render(<Ctl open anchor={rect(10, 20)} />);
    const d = screen.getByRole("dialog");
    expect(d.style.top).toBe("44px");      // under the anchor: 40 + 4
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 400 });
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(d.style.top).toBe("8px");       // 400 - 500 - 8 < 8 → the top edge
  });
});

describe("<Window modal={false}>", () => {
  it("no aria-modal, no scrim", () => {
    render(<Ctl open modal={false} />);
    expect(screen.getByRole("dialog").hasAttribute("aria-modal")).toBe(false);
    expect(document.querySelector(".ov-scrim")).toBeNull();
  });
  it("onOutside: pointerdown outside calls it; inside, or inside a layer above, does not", () => {
    const out = vi.fn();
    const { rerender } = render(<Ctl open modal={false} onOutside={out} />);
    fireEvent.pointerDown(screen.getByLabelText("a1"));
    expect(out).not.toHaveBeenCalled();
    rerender(<Ctl open open2 modal={false} onOutside={out} />);
    fireEvent.pointerDown(screen.getByLabelText("b1"));
    expect(out).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getByText("elsewhere"));
    expect(out).toHaveBeenCalledTimes(1);
  });
  it("Esc closes while focus is inside; Esc on the page does not", () => {
    const close = vi.fn();
    render(<Ctl open modal={false} onClose={close} />);
    const page = screen.getByText("elsewhere");
    page.focus();
    fireEvent.keyDown(page, { key: "Escape" });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(close).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByLabelText("a1"), { key: "Escape" });
    expect(close).toHaveBeenCalledTimes(1);
  });
  it("Esc from inside closes it even with a drawer above it on the layer stack (the 补记 panel under a pushed drawer)", () => {
    const close = vi.fn();
    render(<Ctl open modal={false} onClose={close} />);
    const drawer = document.createElement("div"); document.body.appendChild(drawer);
    const pop = pushLayer(drawer);                       // a Drawer opened after the panel
    fireEvent.keyDown(screen.getByLabelText("a1"), { key: "Escape" });
    expect(close).toHaveBeenCalledTimes(1);
    expect(drawer.isConnected).toBe(true);               // the drawer is not the window's to close
    pop(); drawer.remove();
  });
  it("a Listbox open inside it consumes its own Esc first; the next Esc closes the window", () => {
    const close = vi.fn();
    render(<V2TestProvider><Window open modal={false} onClose={close} label="A"><Listbox value={null} options={[{ value: "a", label: "甲" }]} onChange={() => {}} label="x" /></Window></V2TestProvider>);
    const cb = screen.getByRole("combobox", { name: "x" });
    fireEvent.keyDown(cb, { key: "ArrowDown" });
    expect(screen.queryByRole("listbox")).not.toBeNull();
    fireEvent.keyDown(cb, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(close).not.toHaveBeenCalled();
    fireEvent.keyDown(cb, { key: "Escape" });
    expect(close).toHaveBeenCalledTimes(1);
  });
  it("close leaves focus where the user moved it; returns it only when it was still inside", async () => {
    const opener = () => screen.getByText("opener");
    const { rerender } = render(<Ctl open={false} modal={false} />);
    opener().focus();
    rerender(<Ctl open modal={false} />);
    screen.getByText("elsewhere").focus();
    await act(async () => { rerender(<Ctl open={false} modal={false} />); });
    expect(document.activeElement).toBe(screen.getByText("elsewhere"));
    opener().focus();
    rerender(<Ctl open modal={false} />);
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
    await act(async () => { rerender(<Ctl open={false} modal={false} />); });
    expect(document.activeElement).toBe(opener());
  });
});

describe("<Window> and the layer stack", () => {
  it("StrictMode's double effects leave exactly one layer, and none after close", () => {
    const { rerender } = render(<StrictMode><Ctl open /></StrictMode>);
    expect(__layersForTests()).toEqual([screen.getByRole("dialog")]);
    rerender(<StrictMode><Ctl open={false} /></StrictMode>);
    expect(__layersForTests()).toEqual([]);
  });
  it("re-opening during the exit keeps one layer and focus inside; the next close returns focus", async () => {
    motionOk(); vi.useFakeTimers();
    try {
      const { rerender } = render(<Ctl open={false} />);
      screen.getByText("opener").focus();
      rerender(<Ctl open />);
      act(() => { vi.advanceTimersByTime(50); });
      rerender(<Ctl open={false} />);
      act(() => { vi.advanceTimersByTime(100); });
      rerender(<Ctl open />);
      const d = screen.getByRole("dialog");
      expect(__layersForTests()).toEqual([d]);
      expect(d.contains(document.activeElement)).toBe(true);
      act(() => { vi.advanceTimersByTime(1000); });
      expect(screen.getByRole("dialog")).toBe(d);   // the cancelled exit never unmounted it
      rerender(<Ctl open={false} />);
      expect(document.activeElement).toBe(screen.getByText("opener"));
    } finally { vi.useRealTimers(); }
  });
  it("two windows closed out of order leave the stack consistent", () => {
    const { rerender } = render(<Ctl open open2 />);
    const [a, b] = [screen.getByRole("dialog", { name: "A" }), screen.getByRole("dialog", { name: "B" })];
    expect(__layersForTests()).toEqual([a, b]);
    rerender(<Ctl open={false} open2 />);
    expect(__layersForTests()).toEqual([b]);
    fireEvent.keyDown(screen.getByLabelText("b1"), { key: "Escape" });   // B is top: its Esc still works (onClose is a no-op here)
    rerender(<Ctl open={false} open2={false} />);
    expect(__layersForTests()).toEqual([]);
  });
});
