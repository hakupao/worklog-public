import { fireEvent, render, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StrKey } from "../src/i18n/strings";
import { useCanvas } from "../src/chart/useCanvas";
import { Board } from "../src/led/board";
import * as swapMod from "../src/motion/swap";
import * as pageMod from "../src/motion/page";
import { parseV2Route } from "../src/route";
import { Led } from "../src/ui/Led";
import { Shell } from "../src/ui/Shell";
import { rec } from "./canvas-rec";
import { V2TestProvider } from "./helpers";

type Anim = { el: Element; keyframes: Keyframe[] };
let anims: Anim[] = [];
const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const pageAnims = () => anims.filter((a) => (a.el as HTMLElement).classList.contains("v2-page"));

function Chart() {
  const ref = useCanvas(() => {}, [], undefined, { enter: true });
  return <canvas ref={ref} data-chart="" />;
}
function Routed({ led = false, chart = false }: { led?: boolean; chart?: boolean }) {
  const [h, setH] = useState(window.location.hash);
  useEffect(() => {
    const f = () => setH(window.location.hash);
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  const page = parseV2Route(h).page;
  return <Shell page={page} titleKey={`nav.${page}` as StrKey}>{led ? <Led key={page} text={`page ${page}`} /> : chart ? <Chart key={page} /> : <p>{page}</p>}</Shell>;
}
const renderAt = async (hash: string, led = false, chart = false) => {
  window.location.hash = hash; await tick();
  return render(<V2TestProvider><Routed led={led} chart={chart} /></V2TestProvider>);
};

beforeEach(() => {
  anims = [];
  vi.stubGlobal("fetch", vi.fn(async () => json([])));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  document.querySelectorAll("body > a").forEach((a) => a.remove());
  window.location.hash = ""; await tick();
});
const stubAnimate = () => {
  (Element.prototype as unknown as { animate: unknown }).animate = function (this: Element, keyframes: Keyframe[]) {
    anims.push({ el: this, keyframes });
    return { finished: new Promise<void>(() => {}), cancel() {} };
  };
};

describe("Shell — every route.page change goes through navigate / the entrance (§5)", () => {
  it("a link in a drawer (portalled to body) to another page goes through navigate", async () => {
    await renderAt("#/v2/timeline");
    const nav = vi.spyOn(pageMod, "navigate");
    const a = document.createElement("a"); a.href = "#/v2/tasks/x"; a.textContent = "x";
    document.body.appendChild(a);
    fireEvent.click(a);
    expect(nav).toHaveBeenCalledWith("#/v2/tasks/x");
    expect(window.location.hash).toBe("#/v2/tasks/x");
  });
  it("a same-page link (report → report with params) is not intercepted", async () => {
    await renderAt("#/v2/report");
    const nav = vi.spyOn(pageMod, "navigate");
    const a = document.createElement("a"); a.href = "#/v2/report/2026-W40";
    document.body.appendChild(a);
    fireEvent.click(a);
    expect(nav).not.toHaveBeenCalled();
  });
  it("modified or non-left clicks are left to the browser", async () => {
    await renderAt("#/v2/timeline");
    const nav = vi.spyOn(pageMod, "navigate");
    const a = document.createElement("a"); a.href = "#/v2/tasks/x";
    document.body.appendChild(a);
    fireEvent.click(a, { metaKey: true });
    fireEvent.click(a, { button: 1 });
    a.target = "_blank"; fireEvent.click(a);
    expect(nav).not.toHaveBeenCalled();
  });
  it("browser back (plan → now, not navigate's): only the entrance plays, from the left (dir −1), no fade-out", async () => {
    await renderAt("#/v2/plan");
    stubAnimate();
    window.location.hash = "#/v2/now";
    await waitFor(() => expect(pageAnims()).toHaveLength(1));
    expect(pageAnims()[0].keyframes[0].transform).toBe("translateX(-24px)");
    expect(pageAnims()[0].keyframes[0].opacity).toBe(0);
  });
  it("the first mount (no previous page) does not slide", async () => {
    stubAnimate();
    await renderAt("#/v2/plan");
    await tick();
    expect(pageAnims()).toHaveLength(0);
  });
  it("a board the new page mounts on a page change is drawn at once (the window is open before it decides)", async () => {
    await renderAt("#/v2/plan", true);
    await tick();
    const set = vi.spyOn(Board.prototype, "set");
    window.location.hash = "#/v2/now";
    await waitFor(() => expect(set.mock.calls.some((c: unknown[]) => (c[0] as { t: string }[])[0]?.t === "page now")).toBe(true));
    const mine = set.mock.calls.filter((c: unknown[]) => (c[0] as { t: string }[])[0]?.t === "page now");
    expect(mine.every((c: unknown[]) => (c[1] as { animate?: boolean }).animate === false)).toBe(true);
  });
  it("a chart the new page draws at mount rides the slide too (its layout effect runs before Shell's page effect)", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 300, height: 100, left: 0, top: 0, right: 300, bottom: 100, x: 0, y: 0, toJSON() {} } as DOMRect);
    // a fake 2D context for the chart only: the header's boards and their glyph canvases keep jsdom's null
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) { return (this.hasAttribute("data-chart") ? rec().ctx : null) as never; });
    await renderAt("#/v2/plan", false, true);
    await tick();
    // the first page's own chart swaps in (no page change, no opening) a rankDelay frame later: let it land first
    await new Promise((r) => requestAnimationFrame(r)); await tick();
    // an earlier page change whose slide is long over: the new page's chart must not be judged by it
    const now = vi.spyOn(performance, "now");
    now.mockReturnValue(1000);
    pageMod.pageMountedHere("tasks", "plan");
    now.mockReturnValue(5000);
    const sw = vi.spyOn(swapMod, "swapIn");
    window.location.hash = "#/v2/now";
    await tick(); await tick();
    await new Promise((r) => requestAnimationFrame(r)); await tick();   // a wrong swapIn would land a frame later
    expect(window.location.hash).toBe("#/v2/now");
    expect(sw).not.toHaveBeenCalled();
  });
  it("dock: plan, then the current page's key within the fade → stays on the current page, nothing left faded", async () => {
    await renderAt("#/v2/now");
    const outs: { cancel: ReturnType<typeof vi.fn>; keyframes: Keyframe[] }[] = [];
    (Element.prototype as unknown as { animate: unknown }).animate = function (this: Element, keyframes: Keyframe[]) {
      const a = { cancel: vi.fn(), keyframes };
      if ((this as HTMLElement).classList.contains("v2-page")) outs.push(a);
      return { finished: new Promise<void>(() => {}), cancel: a.cancel };
    };
    const nav = vi.spyOn(pageMod, "navigate");
    const dock = document.getElementById("dock")!;
    fireEvent.click(dock.querySelector('a[href="#/v2/plan"]')!);
    fireEvent.click(dock.querySelector('a[href="#/v2/now"]')!);
    expect(nav.mock.calls.map((c: unknown[]) => c[0])).toEqual(["#/v2/plan", "#/v2/now"]);
    expect(outs[0].cancel).toHaveBeenCalled();                  // the fade-out is undone
    await tick();
    expect(window.location.hash).toBe("#/v2/now");
  });
  it("dock: the open page's own key on a filtered page does nothing (its query stays)", async () => {
    await renderAt("#/v2/timeline?unlinked=1");
    const nav = vi.spyOn(pageMod, "navigate");
    fireEvent.click(document.getElementById("dock")!.querySelector('a[href="#/v2/timeline"]')!);
    await tick();
    expect(nav).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("#/v2/timeline?unlinked=1");
  });
  it("dock: a modified click (alt) is left to the browser", async () => {
    await renderAt("#/v2/now");
    const nav = vi.spyOn(pageMod, "navigate");
    fireEvent.click(document.getElementById("dock")!.querySelector('a[href="#/v2/plan"]')!, { altKey: true });
    expect(nav).not.toHaveBeenCalled();
  });
});
