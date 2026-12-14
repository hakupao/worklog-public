import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCanvas } from "../../src/chart/useCanvas";
import { canvasGhost } from "../../src/motion/ghost";
import { swapIntent } from "../../src/motion/intent";
import { osReduced, setReducedSource } from "../../src/motion/tokens";
import { rec } from "../canvas-rec";

// §8: a canvas leaves its old picture as a ghost only when its data changed (dataDeps), under a swap intent, once per
// intent. Hover / selection repaints, a refresh with no intent, the first draw and resizes never ghost.
type Call = { el: Element; kf: Keyframe[]; o: KeyframeAnimationOptions };
let calls: Call[] = [];
beforeEach(() => {
  calls = [];
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 300, height: 100, left: 0, top: 0, right: 300, bottom: 100, x: 0, y: 0, toJSON() {} } as DOMRect);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => rec().ctx as never);
  (Element.prototype as unknown as { animate: unknown }).animate = function (this: Element, kf: Keyframe[], o: KeyframeAnimationOptions) {
    calls.push({ el: this, kf, o });
    return { finished: new Promise<void>(() => {}), cancel() {} };
  };
});
afterEach(() => {
  vi.restoreAllMocks();
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  setReducedSource(osReduced);
  try { localStorage.removeItem("wl-degrade"); } catch { /* none */ }
});

function Chart({ data, sel = null }: { data: string; sel?: string | null }) {
  const ref = useCanvas(() => {}, [data, sel], undefined, { dataDeps: [data] });
  return <div><canvas ref={ref} data-testid="cv" /></div>;
}
const ghosts = () => [...document.querySelectorAll<HTMLCanvasElement>("canvas[data-ghost]")];

describe("useCanvas dataDeps ghosts (§8)", () => {
  it("a hover / selection redraw never ghosts, even under an intent", () => {
    const { rerender } = render(<Chart data="A" />);
    swapIntent(1);
    rerender(<Chart data="A" sel="x" />);
    expect(ghosts()).toHaveLength(0);
  });
  it("a data change under an intent ghosts once per intent", () => {
    const { rerender } = render(<Chart data="A" />);
    swapIntent(1);
    rerender(<Chart data="B" />);
    expect(ghosts()).toHaveLength(1);
    rerender(<Chart data="C" />);
    expect(ghosts()).toHaveLength(1);                                  // same intent id: consumed
    swapIntent(-1);
    rerender(<Chart data="D" />);
    expect(ghosts()).toHaveLength(2);
  });
  it("a data change with no intent (the 5-minute refresh) does not ghost", () => {
    const { rerender } = render(<Chart data="A" />);
    rerender(<Chart data="B" />);
    expect(ghosts()).toHaveLength(0);
  });
  it("the first draw under an intent does not ghost (nothing to leave behind)", () => {
    swapIntent(1);
    render(<Chart data="A" />);
    expect(ghosts()).toHaveLength(0);
  });
  it("degrade() ≥ 2 turns canvas ghosts off", () => {
    localStorage.setItem("wl-degrade", "2");
    const { rerender } = render(<Chart data="A" />);
    swapIntent(1);
    rerender(<Chart data="B" />);
    expect(ghosts()).toHaveLength(0);
  });
  it("no dataDeps given: never a ghost", () => {
    function Bare({ data }: { data: string }) { const ref = useCanvas(() => {}, [data]); return <div><canvas ref={ref} /></div>; }
    const { rerender } = render(<Bare data="A" />);
    swapIntent(1);
    rerender(<Bare data="B" />);
    expect(ghosts()).toHaveLength(0);
  });
});

describe("canvasGhost", () => {
  const cv = () => {
    const box = document.createElement("div"), c = document.createElement("canvas");
    c.width = 300; c.height = 100; box.appendChild(c); document.body.appendChild(box);
    return c;
  };
  afterEach(() => { document.body.innerHTML = ""; });
  it("the old bitmap slides toward −dir and fades over base; the canvas comes in from +dir 16px", () => {
    const c = cv();
    canvasGhost(c, 1);
    const g = ghosts()[0];
    expect(g.hasAttribute("inert")).toBe(true);
    expect(g.getAttribute("aria-hidden")).toBe("true");
    const out = calls.find((x) => x.el === g)!, inn = calls.find((x) => x.el === c)!;
    expect(out.kf.map((k) => k.opacity)).toEqual([1, 0]);
    expect(out.kf[1].transform).toBe("translateX(-16px)");
    expect(out.o).toMatchObject({ duration: 260 });
    expect(inn.kf[0].transform).toBe("translateX(16px)");
    expect(inn.o).toMatchObject({ duration: 260 });
  });
  it("dir 0: the ghost only fades, the canvas does not move", () => {
    const c = cv();
    canvasGhost(c, 0);
    expect(calls.find((x) => x.el === ghosts()[0])!.kf[1].transform).toBe("none");
    expect(calls.find((x) => x.el === c)).toBeUndefined();
  });
  it("reduced motion: nothing", () => {
    setReducedSource(() => true);
    canvasGhost(cv(), 1);
    expect(ghosts()).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });
});
