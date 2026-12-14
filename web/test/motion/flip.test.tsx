import { render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLayoutFlip } from "../../src/motion/flip";
import { activeIntent } from "../../src/motion/intent";
import { EASE, osReduced, setReducedSource } from "../../src/motion/tokens";

// Layout from attributes: each row sits at data-y (height 20); the container's width is its data-w. Element.animate
// is a stub whose `finished` the test resolves, so a ghost's removal never races the assertions.
const H = 20;
type Call = { el: HTMLElement; kf: Keyframe[]; o: KeyframeAnimationOptions; cancel: ReturnType<typeof vi.fn> };
let calls: Call[] = [], finish: (() => void)[] = [];
// a glide in flight: the element is seen `data-off` px below its layout box until the glide is cancelled
const live = new WeakSet<Element>();
beforeEach(() => {
  calls = []; finish = [];
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const y = Number(this.dataset.y ?? 0) + (live.has(this) ? Number(this.dataset.off ?? 0) : 0);
    const w = Number(this.dataset.w ?? 300), top = this.style.top ? parseFloat(this.style.top) : y;
    return { top, left: 0, width: w, height: H, bottom: top + H, right: w, x: 0, y: top, toJSON() {} } as DOMRect;
  });
  (HTMLElement.prototype as unknown as { animate: unknown }).animate = vi.fn(function (this: HTMLElement, kf: Keyframe[], o: KeyframeAnimationOptions) {
    let r!: () => void; const finished = new Promise<void>((res) => { r = res; }); finish.push(r);
    const el = this, cancel = vi.fn(() => { live.delete(el); });
    calls.push({ el: this, kf, o, cancel });
    if (!this.hasAttribute("data-ghost")) live.add(this);
    return { finished, cancel };
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  delete (HTMLElement.prototype as unknown as { animate?: unknown }).animate;
  setReducedSource(osReduced);
  try { localStorage.removeItem("wl-degrade"); } catch { /* none */ }
});

function List({ ids, w = 300, ghost, widthInDeps = true }: { ids: string[]; w?: number; ghost?: boolean; widthInDeps?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutFlip(ref, widthInDeps ? [ids.join(), w] : [ids.join()], ghost === undefined ? undefined : { ghost });
  return <div ref={ref} data-y="0" data-w={w} className="box">{ids.map((id, i) => <div key={id} data-id={id} data-task={`T-${id}`} data-y={i * H} data-w={w}>{id}</div>)}</div>;
}
const ids = (n: number) => Array.from({ length: n }, (_, i) => `r${i}`);
const moves = () => calls.filter((c) => "transform" in c.kf[0] && !c.el.hasAttribute("data-ghost"));
const ghosts = (c: Element) => [...c.querySelectorAll<HTMLElement>("[data-ghost]")];

describe("useLayoutFlip — rows glide, removed rows fade as ghosts (§8)", () => {
  it("two rows swapping places each glide from where they were, over base with the out curve", () => {
    const { rerender } = render(<List ids={["a", "b"]} />);
    rerender(<List ids={["b", "a"]} />);
    const m = moves();
    expect(m.map((c) => [c.el.dataset.id, c.kf[0].transform, c.kf[1].transform])).toEqual(expect.arrayContaining([
      ["a", `translate(0px,${-H}px)`, "none"], ["b", `translate(0px,${H}px)`, "none"],
    ]));
    expect(m).toHaveLength(2);
    for (const c of m) expect(c.o).toMatchObject({ duration: 260, easing: EASE.out });
  });
  it("a removed row leaves an inert, hidden ghost where it was; it fades over quick and goes when done", async () => {
    const { container, rerender } = render(<List ids={["a", "b", "c"]} />);
    rerender(<List ids={["a", "c"]} />);
    const g = ghosts(container);
    expect(g).toHaveLength(1);
    expect(g[0].textContent).toBe("b");
    expect(g[0].hasAttribute("inert")).toBe(true);
    expect(g[0].getAttribute("aria-hidden")).toBe("true");
    expect(g[0].style.top).toBe(`${H}px`);
    const fade = calls.find((c) => c.el === g[0])!;
    expect(fade.kf.map((k) => k.opacity)).toEqual([1, 0]);
    expect(fade.o).toMatchObject({ duration: 180 });
    finish.forEach((f) => f()); await Promise.resolve(); await Promise.resolve();
    expect(ghosts(container)).toHaveLength(0);
  });
  it("ghost: false — a removed row leaves nothing (the toasts have their own exit)", () => {
    const { container, rerender } = render(<List ids={["a", "b"]} ghost={false} />);
    rerender(<List ids={["b"]} ghost={false} />);
    expect(ghosts(container)).toHaveLength(0);
    expect(moves()).toHaveLength(1);                                    // b still closes up
  });
  it("a container that changed width is a resize: no move", () => {
    const { rerender } = render(<List ids={["a", "b"]} w={300} />);
    rerender(<List ids={["b", "a"]} w={200} />);
    expect(moves()).toHaveLength(0);
  });
  it("degrade() ≥ 3: rows still move, removed rows leave no ghost", () => {
    localStorage.setItem("wl-degrade", "3");
    const { container, rerender } = render(<List ids={["a", "b", "c"]} />);
    rerender(<List ids={["c", "a"]} />);
    expect(ghosts(container)).toHaveLength(0);
    expect(moves().length).toBeGreaterThan(0);
  });
  it("an added row sets no swap intent (FLIP only consumes one)", () => {
    const { rerender } = render(<List ids={["a"]} />);
    rerender(<List ids={["a", "b"]} />);
    expect(activeIntent()).toBeNull();
  });
  it("a ghost carries no row id or task mark: lookups by data-id and task highlights never find it", () => {
    const { container, rerender } = render(<List ids={["a", "b", "c"]} />);
    rerender(<List ids={["a", "c"]} />);
    const g = ghosts(container)[0];
    expect(g.hasAttribute("data-id")).toBe(false);
    expect(g.getAttribute("data-ghost-id")).toBe("b");
    expect(g.hasAttribute("data-task")).toBe(false);
    expect(container.querySelector('[data-id="b"]')).toBeNull();
  });
  it("a wholesale change is no ghost show: more than 12 removed, or more than half the list", () => {
    const a = render(<List ids={ids(20)} />);
    a.rerender(<List ids={ids(7)} />);                                 // 13 removed
    expect(ghosts(a.container)).toHaveLength(0);
    a.unmount();
    const b = render(<List ids={["a", "b", "c", "d"]} />);
    b.rerender(<List ids={["d"]} />);                                  // 3 of 4
    expect(ghosts(b.container)).toHaveLength(0);
    b.rerender(<List ids={["d", "e", "f", "g"]} />);
    b.rerender(<List ids={["d", "e", "f"]} />);                       // 1 of 4: a ghost
    expect(ghosts(b.container)).toHaveLength(1);
  });
  it("the last row of a short list still fades (the half rule is for bulk changes)", () => {
    const a = render(<List ids={["a"]} />);
    a.rerender(<List ids={[]} />);                                     // 1 of 1
    expect(ghosts(a.container)).toHaveLength(1);
    a.unmount();
    const b = render(<List ids={["a", "b"]} />);
    b.rerender(<List ids={[]} />);                                     // 2 of 2: still a small change
    expect(ghosts(b.container)).toHaveLength(2);
  });
  it("a removed row that was off screen leaves no ghost; the one on screen does", () => {
    const vh = window.innerHeight, n = Math.ceil(vh / H) + 4, all = ids(n);
    const { container, rerender } = render(<List ids={all} />);
    rerender(<List ids={all.filter((x) => x !== "r1" && x !== all[n - 1])} />);
    expect(ghosts(container).map((g) => g.textContent)).toEqual(["r1"]);
  });
  it("interruptible: a change during a glide starts the next glide from where the row is seen", () => {
    const { container, rerender } = render(<List ids={["a", "b"]} />);
    rerender(<List ids={["b", "a"]} />);                               // a glides 0 → 20 (from translate(0,-20))
    const a = container.querySelector<HTMLElement>('[data-id="a"]')!;
    a.dataset.off = "-10";                                             // halfway: seen at 10
    const first = calls.find((c) => c.el === a)!;
    calls = [];
    rerender(<List ids={["a", "b"]} />);                               // a back to 0
    expect(first.cancel).toHaveBeenCalled();
    const next = calls.find((c) => c.el === a)!;
    expect(next.kf[0].transform).toBe("translate(0px,10px)");         // from 10 (seen), not 20 (its layout box)
  });
  it("a resize between commits re-measures: the next change compares with the new layout", () => {
    let fire: () => void = () => {};
    vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { fire = cb; } observe() {} disconnect() {} });
    const { rerender } = render(<List ids={["a", "b"]} w={300} widthInDeps={false} />);
    rerender(<List ids={["a", "b"]} w={200} widthInDeps={false} />);  // the box narrows; no deps change
    fire();
    rerender(<List ids={["b", "a"]} w={200} widthInDeps={false} />);
    expect(moves()).toHaveLength(2);                                   // without the re-measure: "width changed", no move
    vi.unstubAllGlobals();
  });
  it("reduced motion: nothing at all", () => {
    setReducedSource(() => true);
    const { container, rerender } = render(<List ids={["a", "b", "c"]} />);
    rerender(<List ids={["c", "a"]} />);
    expect(calls).toHaveLength(0);
    expect(ghosts(container)).toHaveLength(0);
  });
});

describe("useLayoutFlip — M3 review LOWs (container mounting late; a resize mid-glide)", () => {
  function Late({ ready, ids, w }: { ready: boolean; ids: string[]; w: number }) {
    const ref = useRef<HTMLDivElement>(null);
    useLayoutFlip(ref, [ready, ids.join()]);
    if (!ready) return <p>loading</p>;
    return <div ref={ref} data-y="0" data-w={w}>{ids.map((id, i) => <div key={id} data-id={id} data-y={i * H} data-w={w}>{id}</div>)}</div>;
  }
  it("a container that appears after a loading branch is observed: a resize then re-measures it", () => {
    const seen: Element[] = [];
    let fire: () => void = () => {};
    vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { fire = cb; } observe(el: Element) { seen.push(el); } disconnect() {} });
    const { container, rerender } = render(<Late ready={false} ids={["a", "b"]} w={300} />);
    rerender(<Late ready ids={["a", "b"]} w={300} />);
    expect(seen).toEqual([container.firstElementChild]);
    rerender(<Late ready ids={["a", "b"]} w={200} />);                  // narrower; no deps change
    fire();
    rerender(<Late ready ids={["b", "a"]} w={200} />);
    expect(moves()).toHaveLength(2);                                   // without the observer: "width changed", no move
    vi.unstubAllGlobals();
  });
  it("a commit that changes the width mid-glide does not snap the row: it glides on from where it is seen", () => {
    const { container, rerender } = render(<List ids={["a", "b"]} w={300} />);
    rerender(<List ids={["b", "a"]} w={300} />);                       // a glides
    const a = container.querySelector<HTMLElement>('[data-id="a"]')!;
    a.dataset.off = "-10";
    const first = calls.find((c) => c.el === a)!;
    calls = [];
    rerender(<List ids={["b", "a"]} w={200} />);                       // a width change: no new move
    expect(first.cancel).toHaveBeenCalled();
    const next = calls.filter((c) => c.el === a);
    expect(next.map((c) => c.kf[0].transform)).toEqual(["translate(0px,-10px)"]);
  });
});
