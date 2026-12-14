import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCanvas } from "../../src/chart/useCanvas";
import * as inkFx from "../../src/ink/fx";
import { beginOpening, swapIntent } from "../../src/motion/intent";
import * as pageMod from "../../src/motion/page";
import { navigate, pageMountedHere } from "../../src/motion/page";
import * as swap from "../../src/motion/swap";
import { applyWorld } from "../../src/world/store";
import { rec } from "../canvas-rec";

// the decision waits a microtask, the swapIn the rankDelay frame after it
const micro = async () => { await new Promise<void>((r) => queueMicrotask(r)); await new Promise((r) => requestAnimationFrame(r)); };

// A canvas's first draw (§5, §I-5-6): inside the page slide it rides in with the page; one that first draws after the
// slide (its data came late), or outside any page change, swaps in (dir 0, "plain"). Only canvases that opt in.
let now = 1000;
const firsts: Keyframe[] = [];
beforeEach(() => {
  now = 1000; firsts.length = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 300, height: 100, left: 0, top: 0, right: 300, bottom: 100, x: 0, y: 0, toJSON() {} } as DOMRect);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => rec().ctx as never);
  (Element.prototype as unknown as { animate: unknown }).animate = function (k: Keyframe[]) {
    firsts.push(k[0]); return { finished: Promise.resolve(), cancel() {} };
  };
});
afterEach(() => { delete (Element.prototype as unknown as { animate?: unknown }).animate; });

function Cv({ enter }: { enter?: boolean }) {
  const ref = useCanvas(() => {}, [], undefined, enter ? { enter: true } : undefined);
  return <canvas ref={ref} data-testid="cv" />;
}

describe("useCanvas first-draw entrance", () => {
  it("first drawn inside the slide: no animation of its own", async () => {
    const sw = vi.spyOn(swap, "swapIn");
    pageMountedHere("plan", "now");
    now = 1100;
    render(<Cv enter />);
    await micro();
    expect(sw).not.toHaveBeenCalled();
  });
  it("first drawn after the slide, 表: swapIn(el, omote, 0, 0, plain)", async () => {
    const sw = vi.spyOn(swap, "swapIn");
    applyWorld("omote");
    pageMountedHere("plan", "now");
    now = 1300;
    const { getByTestId } = render(<Cv enter />);
    await micro();
    expect(sw).toHaveBeenCalledWith(getByTestId("cv"), "omote", 0, 0, "plain");
  });
  it("first drawn after the slide, 里: swapIn(el, ura, 0, 0, plain), a plain fade from opacity 0", async () => {
    const sw = vi.spyOn(swap, "swapIn");
    applyWorld("ura");
    pageMountedHere("plan", "now");
    now = 1300;
    const { getByTestId } = render(<Cv enter />);
    await micro();
    expect(sw).toHaveBeenCalledWith(getByTestId("cv"), "ura", 0, 0, "plain");
    expect(firsts.at(-1)).toEqual({ opacity: 0 });
  });
  it("outside any page change and the opening (a drawer, a late block): swapIn too", async () => {
    const sw = vi.spyOn(swap, "swapIn");
    render(<Cv enter />);
    await micro();
    expect(sw).toHaveBeenCalledTimes(1);
  });
  it("a new row's canvas under a swap intent (§8): it swaps in with the intent's direction, like the row's boards", async () => {
    const sw = vi.spyOn(swap, "swapIn");
    swapIntent(-1);
    const { getByTestId } = render(<Cv enter />);
    await micro();
    expect(sw).toHaveBeenCalledWith(getByTestId("cv"), "ura", -1, 0, "plain");
  });
  it("only the first draw: a redraw does not swap in again", async () => {
    const sw = vi.spyOn(swap, "swapIn");
    const v = render(<Cv enter />);
    await micro();
    v.rerender(<Cv enter />);
    await micro();
    expect(sw).toHaveBeenCalledTimes(1);
  });
  it("a canvas that does not opt in (the stats views) never swaps in", async () => {
    const sw = vi.spyOn(swap, "swapIn");
    pageMountedHere("plan", "now");
    now = 1300;
    render(<Cv />);
    await micro();
    expect(sw).not.toHaveBeenCalled();
  });
  it("the app opening: 表 rises with the rest of the page (enter), 里 does nothing", async () => {
    const sw = vi.spyOn(swap, "swapIn"), en = vi.spyOn(inkFx, "enter");
    beginOpening();
    applyWorld("omote");
    const a = render(<Cv enter />);
    await micro();
    expect(en).toHaveBeenCalledWith([a.getByTestId("cv")]);
    a.unmount();
    applyWorld("ura");
    render(<Cv enter />);
    await micro();
    expect(en).toHaveBeenCalledTimes(1);
    expect(sw).not.toHaveBeenCalled();
  });
  it("inside an overlay ([data-ov], a drawer's day strip): no entrance of its own", async () => {
    const sw = vi.spyOn(swap, "swapIn");
    render(<div data-ov="open"><Cv enter /></div>);
    await micro();
    expect(sw).not.toHaveBeenCalled();
  });
  it("many late canvases at once: row-order delays (rankDelay), not all at 0", async () => {
    const sw = vi.spyOn(swap, "swapIn");
    let top = 0;
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockImplementation(() => { const t = (top += 30); return { width: 300, height: 20, left: 0, top: t, right: 300, bottom: t + 20, x: 0, y: t, toJSON() {} } as DOMRect; });
    render(<><Cv enter /><Cv enter /><Cv enter /></>);
    await micro();
    expect(sw.mock.calls.map((c: unknown[]) => c[3]).sort((a, b) => Number(a) - Number(b))).toEqual([0, 24, 48]);
  });
  // CI (ubuntu) ran Shell's passive page effect after the canvas's microtask: the decision must not depend on that order
  describe("mounted before Shell's page effect runs (the new page's layout effects come first)", () => {
    const tick = () => new Promise<void>((r) => setTimeout(r, 0));
    afterEach(async () => { document.body.innerHTML = ""; window.location.hash = ""; await tick(); });
    it("navigate(): the change is marked before the hash write, so the canvas rides the slide", async () => {
      const sw = vi.spyOn(swap, "swapIn");
      pageMountedHere("tasks", "now");                              // an earlier change, long over
      now = 5000;
      window.location.hash = "#/v2/now"; await tick();
      const hall = document.createElement("div"); hall.className = "v2-hall";
      const pg = document.createElement("main"); pg.className = "v2-page"; hall.appendChild(pg); document.body.appendChild(hall);
      navigate("#/v2/plan");
      await tick();                                                 // the fade has finished, the hash is written
      expect(window.location.hash).toBe("#/v2/plan");
      render(<Cv enter />);                                         // the new page's chart, before pageMountedHere
      await micro(); await tick();
      pageMountedHere("plan", "now");
      await micro();
      expect(sw).not.toHaveBeenCalled();
    });
    it("a hashchange to another page (back / forward, a link) marks it too", async () => {
      const sw = vi.spyOn(swap, "swapIn");
      const off = pageMod.watchPageChanges();
      pageMountedHere("tasks", "now");
      now = 5000;
      window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: "http://x/#/v2/plan", newURL: "http://x/#/v2/now" }));
      render(<Cv enter />);
      await micro(); await tick();
      pageMountedHere("now", "plan");
      await micro();
      off();
      expect(sw).not.toHaveBeenCalled();
    });
    it("a hashchange within the same page (a query) marks nothing: a late canvas still swaps in", async () => {
      const sw = vi.spyOn(swap, "swapIn");
      const off = pageMod.watchPageChanges();
      window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: "http://x/#/v2/now", newURL: "http://x/#/v2/now?x=1" }));
      render(<Cv enter />);
      await micro();
      off();
      expect(sw).toHaveBeenCalledTimes(1);
    });
  });
});
