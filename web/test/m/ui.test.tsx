import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DayNav } from "../../src/m/ui/DayNav";
import { Seg } from "../../src/m/ui/Seg";
import { Sheet } from "../../src/m/ui/Sheet";
import { Empty, ErrorState, Loading } from "../../src/m/ui/State";
import { useSwipe } from "../../src/m/ui/swipe";
import { DUR, EASE, osReduced, setReducedSource } from "../../src/motion/tokens";
import { V2TestProvider } from "../helpers";
import { installAnim, uninstallAnim } from "./anim-env";

function Host({ onClose = () => {} }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <V2TestProvider>
      <button type="button" onClick={() => setOpen(true)}>open</button>
      {open && <Sheet title="标题" onClose={() => { setOpen(false); onClose(); }}><p>内容</p></Sheet>}
    </V2TestProvider>
  );
}

describe("Sheet", () => {
  it("opens with focus on close, locks page scroll, and gives both back on Esc", () => {
    render(<Host />);
    const opener = screen.getByText("open");
    opener.focus(); fireEvent.click(opener);
    expect(screen.getByRole("dialog", { name: "标题" })).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "关闭" }));
    expect(screen.getByRole("button", { name: "关闭" })).toHaveTextContent("[×]");
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body.style.overflow).toBe("");
    expect(document.activeElement).toBe(opener);
  });
  it("Tab wraps inside the sheet, both ways (B5)", () => {
    render(
      <V2TestProvider>
        <Sheet title="标题" onClose={() => {}}><button type="button">甲</button><button type="button">乙</button></Sheet>
      </V2TestProvider>,
    );
    const close = screen.getByRole("button", { name: "关闭" }), last = screen.getByText("乙");
    last.focus();
    fireEvent.keyDown(document.activeElement!, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(document.activeElement!, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });
  it("Esc while an IME is composing does not close", () => {
    render(<Host />);
    fireEvent.click(screen.getByText("open"));
    fireEvent.keyDown(document, { key: "Escape", isComposing: true });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
  it("Esc with keyCode 229 (Safari's confirming keydown) does not close", () => {
    render(<Host />);
    fireEvent.click(screen.getByText("open"));
    fireEvent.keyDown(document, { key: "Escape", keyCode: 229 });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
  it("closes on the scrim and on a long downward drag, not a short one", () => {
    const onClose = vi.fn();
    const { container } = render(<Host onClose={onClose} />);
    fireEvent.click(screen.getByText("open"));
    const zone = container.querySelector(".m-grabzone")!;
    fireEvent.pointerDown(zone, { clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(zone, { clientY: 150, pointerId: 1 });
    fireEvent.pointerUp(zone, { clientY: 150, pointerId: 1 });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(zone, { clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(zone, { clientY: 220, pointerId: 1 });
    fireEvent.pointerUp(zone, { clientY: 220, pointerId: 1 });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("open"));
    fireEvent.click(container.querySelector(".m-scrim")!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe("State", () => {
  it("loading, error with retry, empty", () => {
    const retry = vi.fn();
    const { container } = render(<V2TestProvider><Loading rows={2} /><ErrorState error={new Error("x")} onRetry={retry} /><Empty>空</Empty></V2TestProvider>);
    expect(container.querySelectorAll(".m-skel-row")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "重新载入" }));
    expect(retry).toHaveBeenCalled();
    expect(screen.getByText("空")).toBeInTheDocument();
  });
});

describe("DayNav", () => {
  it("titles the day and stops at max", () => {
    const go = vi.fn();
    render(<V2TestProvider><DayNav date="2026-10-13" today="2026-10-13" max="2026-10-13" onGo={go} sub="3 条" /></V2TestProvider>);
    expect(screen.getByText("10/13 周二 · 今天")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "后一天" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "前一天" }));
    expect(go).toHaveBeenCalledWith(-1);
  });
});

describe("useSwipe", () => {
  function Body({ onSwipe }: { onSwipe: (d: 1 | -1) => void }) {
    const sw = useSwipe(onSwipe);
    return <div data-testid="body" {...sw}><div className="m-sheet" data-testid="sheet">s</div><span data-testid="plain">p</span></div>;
  }
  const swipe = (el: Element) => {
    fireEvent.touchStart(el, { touches: [{ clientX: 300, clientY: 100 }] });
    fireEvent.touchEnd(el, { changedTouches: [{ clientX: 100, clientY: 105 }] });
  };
  it("fires on a horizontal swipe in the page", () => {
    const h = vi.fn();
    render(<Body onSwipe={h} />);
    swipe(screen.getByTestId("plain"));
    expect(h).toHaveBeenCalledTimes(1);
  });
  it("ignores a touch that starts inside an open sheet", () => {
    const h = vi.fn();
    render(<Body onSwipe={h} />);
    swipe(screen.getByTestId("sheet"));
    expect(h).not.toHaveBeenCalled();
  });
});

describe("Seg thumb (MP2)", () => {
  /** Every button of a group is W px wide, side by side; the thumb's box is left alone. */
  let W = 100;
  function boxes() {
    const idx = (el: HTMLElement) => [...el.parentElement!.querySelectorAll(":scope>button")].indexOf(el);
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) { return this.matches("button") ? 2 + idx(this) * W : 0; });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) { return this.matches("button") ? W : this.matches(".m-seg") ? 3 * W + 4 : 0; });
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockReturnValue(2);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(44);
  }
  const OPTS: ["a" | "b" | "c", string][] = [["a", "甲"], ["b", "乙"], ["c", "丙"]];
  const seg = (v: "a" | "b" | "c", label = "组", remember = false) => <Seg label={label} value={v} options={OPTS} onChange={() => {}} remember={remember} />;
  const animSpy = () => vi.spyOn(Element.prototype, "animate");
  /** A ResizeObserver as a browser's: it reports once right after observe() (before the first paint), then on demand. */
  function ro(gone = () => {}) {
    const cbs: (() => void)[] = [];
    vi.stubGlobal("ResizeObserver", class { constructor(private cb: () => void) { cbs.push(cb); } observe() { this.cb(); } disconnect() { gone(); } });
    return () => act(() => { cbs.forEach((f) => f()); });
  }
  const thumb = () => document.querySelector<HTMLElement>(".m-seg>.m-seg-thumb")!;
  const thumbCalls = (spy: ReturnType<typeof animSpy>) => spy.mock.calls.filter((_, i) => spy.mock.contexts[i] === thumb());
  afterEach(() => { W = 100; uninstallAnim(); setReducedSource(osReduced); });

  it("first render: the thumb sits on the pressed button, not animated; a change slides it once over DUR.base", () => {
    installAnim(); boxes();
    const spy = animSpy();
    const { rerender } = render(seg("b"));
    expect(thumb()).toHaveAttribute("aria-hidden", "true");
    expect(thumb().style.left).toBe("102px");
    expect(thumb().style.width).toBe("100px");
    expect(thumbCalls(spy)).toHaveLength(0);
    rerender(seg("c"));
    expect(thumb().style.left).toBe("202px");
    const calls = thumbCalls(spy);
    expect(calls).toHaveLength(1);
    expect((calls[0][0] as Keyframe[])[0].transform).toBe("translateX(-100px)");
    expect(calls[0][1]).toMatchObject({ duration: DUR.base, easing: EASE.out });
  });

  it("remember (统计's range, remounted with its page): slides from the old segment", () => {
    installAnim(); boxes();
    const first = render(seg("a", "范围", true));
    first.unmount();
    const spy = vi.spyOn(Element.prototype, "animate");
    render(seg("c", "范围", true));
    const calls = thumbCalls(spy);
    expect(calls).toHaveLength(1);
    expect((calls[0][0] as Keyframe[])[0].transform).toBe("translateX(-200px)");
  });

  it("another control with the same label but other options (案件's 状态 filter, the plan sheet's 状态): no slide on its first render", () => {
    installAnim(); boxes();
    render(seg("a", "状态")).unmount();
    const spy = animSpy();
    render(<Seg label="状态" value="z" options={[["x", "X"], ["y", "Y"], ["z", "Z"]]} onChange={() => {}} />);
    expect(thumb().style.left).toBe("202px");
    expect(thumbCalls(spy)).toHaveLength(0);
  });

  it("review L1: without remember, a remount (a plan sheet per item, a tab come back to) never slides on its first render", () => {
    installAnim(); boxes();
    render(seg("a", "状态")).unmount();
    const spy = animSpy();
    const { rerender } = render(seg("c", "状态"));
    expect(thumb().style.left).toBe("202px");
    expect(thumbCalls(spy)).toHaveLength(0);
    rerender(seg("b", "状态"));                                          // the same instance still slides
    expect(thumbCalls(spy)).toHaveLength(1);
  });

  it("review L3: a resize while the thumb slides finishes the slide before re-placing it", () => {
    installAnim(); boxes();
    const report = ro();
    const { rerender } = render(seg("a"));
    rerender(seg("c"));
    const slide = thumb().getAnimations()[0];
    expect(slide).toBeDefined();
    report();                                                           // a report with no size change: the slide goes on
    expect(slide.playState).toBe("running");
    W = 90;
    report();
    expect(slide.playState).toBe("finished");
    expect(thumb().getAnimations()).toHaveLength(0);
    expect(thumb().style.left).toBe("182px");
  });

  it("re-check MEDIUM: a remember remount's slide survives the observer's first report (no size change)", () => {
    installAnim(); boxes();
    ro();
    render(seg("a", "范围", true)).unmount();
    render(seg("c", "范围", true));                                     // observe() reports at once, as a browser does
    const a = thumb().getAnimations();
    expect(a).toHaveLength(1);
    expect(a[0].playState).toBe("running");
  });

  it("anim=off: placed, never animated", () => {
    installAnim(); boxes();
    setReducedSource(() => true);
    const spy = vi.spyOn(Element.prototype, "animate");
    const { rerender } = render(seg("a"));
    rerender(seg("b"));
    expect(thumb().style.left).toBe("102px");
    expect(spy).not.toHaveBeenCalled();
  });

  it("the group's size changes (window resize, no ResizeObserver): the thumb follows the new box, no animation", () => {
    installAnim(); boxes();
    vi.stubGlobal("ResizeObserver", undefined);
    const spy = vi.spyOn(Element.prototype, "animate");
    render(seg("b"));
    W = 80;
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(thumb().style.left).toBe("82px");
    expect(thumb().style.width).toBe("80px");
    expect(thumbCalls(spy)).toHaveLength(0);
  });

  it("the group's size changes (ResizeObserver): re-placed on its callback, no animation; disconnected on unmount", () => {
    installAnim(); boxes();
    const gone = vi.fn();
    const report = ro(gone);
    const spy = vi.spyOn(Element.prototype, "animate");
    const { unmount } = render(seg("c"));
    W = 90;
    report();
    expect(thumb().style.left).toBe("182px");
    expect(thumbCalls(spy)).toHaveLength(0);
    unmount();
    expect(gone).toHaveBeenCalled();
  });
});
