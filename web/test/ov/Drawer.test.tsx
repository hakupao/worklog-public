import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Drawer } from "../../src/ui/Drawer";
import { __layersForTests, __resetLayersForTests } from "../../src/ui/ov/layers";
import { Window } from "../../src/ui/ov/Window";
import { V2TestProvider } from "../helpers";

const mm = (reduce: boolean) => vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduce && q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {} }));
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); __resetLayersForTests(); });
const drawer = () => document.querySelector<HTMLElement>("aside.ov-drawer")!;

/** A drawer with a delete button that opens a confirm Window above it (mockup ④). */
function Harness({ onDrawerClose }: { onDrawerClose: () => void }) {
  const [win, setWin] = useState(false);
  return (
    <V2TestProvider>
      <Drawer open onClose={onDrawerClose} label="dw">
        <button onClick={() => setWin(true)}>del</button>
        <Window open={win} onClose={() => setWin(false)} label="confirm"><button>ok</button></Window>
      </Drawer>
    </V2TestProvider>
  );
}

describe("<Drawer> on the B grammar", () => {
  beforeEach(() => mm(true));   // reduced motion: a closed Window unmounts at once, focus return is observable
  it("is a square opaque panel: .ov-drawer, no glass", () => {
    render(<Drawer open onClose={() => {}} label="x"><button>a</button></Drawer>);
    expect(drawer().classList.contains("ov-drawer")).toBe(true);
    expect(drawer().classList.contains("lg2")).toBe(false);
    expect(drawer().hasAttribute("data-edge")).toBe(false);
    // the old content scope / open flag are gone (Task 4): open state is [data-ov]
    expect(drawer().classList.contains("v2-drawer")).toBe(false);
    expect(drawer().classList.contains("on")).toBe(false);
    expect(document.querySelector(".ov-scrim")).not.toBeNull();
  });
  it("is on the layer stack while open, off it when closed", () => {
    const { rerender } = render(<Drawer open onClose={() => {}} label="x"><button>a</button></Drawer>);
    expect(__layersForTests()).toEqual([drawer()]);
    rerender(<Drawer open={false} onClose={() => {}} label="x"><button>a</button></Drawer>);
    expect(__layersForTests()).toEqual([]);
  });
  it("Esc with focus in a Window above it closes only the Window; focus goes back inside the drawer", () => {
    const onClose = vi.fn();
    render(<Harness onDrawerClose={onClose} />);
    const del = screen.getByRole("button", { name: "del" });
    del.focus();
    fireEvent.click(del);
    const win = screen.getByRole("dialog", { name: "confirm" });
    fireEvent.keyDown(win, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "confirm" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(del);
  });
  it("Esc with focus fallen to <body> and a Window above it closes only the Window (the body fallback asks the layer stack)", () => {
    const onClose = vi.fn();
    render(<Harness onDrawerClose={onClose} />);
    const del = screen.getByRole("button", { name: "del" });
    del.focus();
    fireEvent.click(del);
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "confirm" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(drawer().contains(document.activeElement)).toBe(true);
    // now the drawer is on top: the same fallback closes it
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it("Tab with focus on <body> while a Window is above it goes to the Window, not the drawer", () => {
    render(<Harness onDrawerClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "del" }));
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByRole("dialog", { name: "confirm" }));
  });
});

describe("<Drawer> motion", () => {
  beforeEach(() => { vi.useFakeTimers(); mm(false); });
  it("rests hidden with no data-ov (no exit frames on first paint); data-ov goes enter → open, exit on close, then away", () => {
    const { rerender } = render(<Drawer open={false} onClose={() => {}} label="x"><button>a</button></Drawer>);
    expect(drawer().hasAttribute("data-ov")).toBe(false);
    expect(document.querySelector(".ov-scrim")).toBeNull();
    rerender(<Drawer open onClose={() => {}} label="x"><button>a</button></Drawer>);
    expect(drawer().dataset.ov).toBe("enter");
    act(() => { vi.advanceTimersByTime(50); });
    expect(drawer().dataset.ov).toBe("open");
    rerender(<Drawer open={false} onClose={() => {}} label="x"><button>a</button></Drawer>);
    expect(drawer().dataset.ov).toBe("exit");
    expect(drawer().hasAttribute("inert")).toBe(true);
    act(() => { vi.advanceTimersByTime(500); });
    expect(drawer().hasAttribute("data-ov")).toBe(false);
    expect(document.querySelector(".ov-scrim")).toBeNull();
  });
  it("during the exit the last content stays rendered (inert, aria-hidden), even when the caller has already dropped it; gone after", () => {
    const { rerender } = render(<Drawer open onClose={() => {}} label="x"><button>a</button></Drawer>);
    act(() => { vi.advanceTimersByTime(50); });
    rerender(<Drawer open={false} onClose={() => {}} label="x">{null}</Drawer>);   // TimelinePage drops its child on close
    expect(drawer().dataset.ov).toBe("exit");
    expect(drawer().querySelector("button")!.textContent).toBe("a");
    expect(drawer().hasAttribute("inert")).toBe(true);
    expect(drawer().getAttribute("aria-hidden")).toBe("true");
    act(() => { vi.advanceTimersByTime(500); });
    expect(drawer().querySelector("button")).toBeNull();
  });
  it("a re-open shows the new content, not the cached one", () => {
    const { rerender } = render(<Drawer open onClose={() => {}} label="x"><button>a</button></Drawer>);
    rerender(<Drawer open={false} onClose={() => {}} label="x">{null}</Drawer>);
    rerender(<Drawer open onClose={() => {}} label="x"><button>b</button></Drawer>);
    expect(drawer().querySelector("button")!.textContent).toBe("b");
  });
});

describe("<Drawer> exit under reduced motion", () => {
  beforeEach(() => mm(true));
  it("content unmounts at once", () => {
    const { rerender } = render(<Drawer open onClose={() => {}} label="x"><button>a</button></Drawer>);
    rerender(<Drawer open={false} onClose={() => {}} label="x">{null}</Drawer>);
    expect(drawer().querySelector("button")).toBeNull();
    expect(drawer().hasAttribute("data-ov")).toBe(false);
  });
});
