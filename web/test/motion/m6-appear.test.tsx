import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Badge } from "../../src/badge/Badge";
import { InlineEdit } from "../../src/components/InlineEdit";
import { STRINGS } from "../../src/i18n/strings";
import { ghostAt } from "../../src/motion/ghost";
import { EASE, osReduced, setReducedSource } from "../../src/motion/tokens";
import { UsagePage } from "../../src/pages/UsagePage";
import { PolishMark } from "../../src/ui/PolishMark";
import { Updating } from "../../src/ui/Updating";
import { V2TestProvider } from "../helpers";

/* §9 appear / disappear moments. jsdom has no WAAPI: Element.animate is a stub that records each call and returns an
 * animation whose `finished` the test resolves; every element has a 100 × 20 box (a zero box makes no ghost). */
type Call = { el: Element; kf: Keyframe[] | PropertyIndexedKeyframes; o: KeyframeAnimationOptions; cancel: () => void; done: () => void; fail: () => void };
let calls: Call[] = [], finish: (() => void)[] = [];
beforeEach(() => {
  calls = []; finish = [];
  setReducedSource(() => false);
  (Element.prototype as unknown as { animate: unknown }).animate = vi.fn(function (this: Element, kf: Keyframe[], o: KeyframeAnimationOptions) {
    let r!: () => void, j!: () => void; const finished = new Promise<void>((res, rej) => { r = res; j = () => rej(new DOMException("cancelled", "AbortError")); }); finish.push(r);
    const cancel = vi.fn();
    calls.push({ el: this, kf, o, cancel, done: r, fail: j });
    return { finished, cancel };
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() =>
    ({ top: 10, left: 10, width: 100, height: 20, bottom: 30, right: 110, x: 10, y: 10, toJSON() {} }) as DOMRect);
});
afterEach(() => {
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  setReducedSource(osReduced);
});
const ghosts = (root: ParentNode = document.body) => [...root.querySelectorAll<HTMLElement>("[data-ghost]")];
const callOn = (el: Element | null | undefined) => calls.find((c) => c.el === el);
const settle = async () => { finish.forEach((f) => f()); await Promise.resolve(); await Promise.resolve(); };

describe("PolishMark 润 / 原 popover (§9: as a popover)", () => {
  const mount = () => render(<V2TestProvider lang="zh"><PolishMark meta={{ raw: "帳票なおす", pinned: false }} entity="task" entityId="T1" field="title" /></V2TestProvider>);
  it("opens with mo-in over tap (v2.css); closing leaves a copy in place that fades over tap", async () => {
    const css = readFileSync("src/styles/v2.css", "utf8").replace(/\s/g, "");
    expect(css).toContain("html.v2.pm-pop{animation:mo-invar(--d-tap)var(--ease-out)}");
    const { container } = mount();
    const key = screen.getByRole("button", { name: "已润色" });
    fireEvent.click(key);
    expect(container.querySelector(".pm-pop:not([data-ghost])")).not.toBeNull();
    fireEvent.click(key);
    expect(container.querySelector(".pm-pop:not([data-ghost])")).toBeNull();
    const g = ghosts(container);
    expect(g).toHaveLength(1);
    expect(g[0].classList.contains("pm-pop")).toBe(true);
    expect(g[0].parentElement!.classList.contains("pm")).toBe(true);    // in place, not on <body>
    expect(g[0].hasAttribute("inert")).toBe(true);
    expect(g[0].style.animation).toBe("none");                          // never replays mo-in
    const fade = callOn(g[0])!;
    expect((fade.kf as Keyframe[]).map((k: Keyframe) => k.opacity)).toEqual([1, 0]);
    expect(fade.o).toMatchObject({ duration: 120 });
    await settle();
    expect(ghosts(container)).toHaveLength(0);
  });
  it("reduced motion: closes at once, no copy", () => {
    setReducedSource(() => true);
    const { container } = mount();
    const key = screen.getByRole("button", { name: "已润色" });
    fireEvent.click(key); fireEvent.click(key);
    expect(ghosts(container)).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });
});

describe("InlineEdit view ⇄ edit (§9: crossfade over tap, the size never jumps)", () => {
  // the host is 20px tall around the text and 40px around the field; `data-seen` = a height mid-tween
  beforeEach(() => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const h = this instanceof HTMLElement && this.dataset.seen ? Number(this.dataset.seen)
        : this.classList.contains("host") ? (this.querySelector(".inline-edit:not([data-ghost])") ? 40 : 20) : 20;
      return { top: 10, left: 10, width: 100, height: h, bottom: 10 + h, right: 110, x: 10, y: 10, toJSON() {} } as DOMRect;
    });
  });
  const mount = () => render(<div className="host" style={{ height: "auto" }}><InlineEdit value="旧的摘要" ariaLabel="摘要" onSave={async () => {}} /></div>);
  const tweens = (host: Element) => calls.filter((c) => c.el === host);
  it("into edit: the field fades in over tap, the text's copy fades out in place, the parent's height tweens old → new; focus stays in the field", () => {
    const { container } = mount();
    const host = container.querySelector<HTMLElement>(".host")!;
    fireEvent.click(screen.getByRole("button", { name: /^摘要：旧的摘要/ }));
    const box = screen.getByRole("textbox", { name: "摘要" });
    expect(document.activeElement).toBe(box);
    const field = container.querySelector(".inline-edit:not([data-ghost])")!;
    expect(callOn(field)).toMatchObject({ kf: [{ opacity: 0 }, { opacity: 1 }], o: { duration: 120 } });
    const g = ghosts(host);
    expect(g).toHaveLength(1);
    expect(g[0].textContent).toBe("旧的摘要");
    expect(callOn(g[0])!.o).toMatchObject({ duration: 120 });
    expect(tweens(host)).toEqual([expect.objectContaining({ kf: { height: ["20px", "40px"] }, o: { duration: 120, easing: EASE.out } })]);
    expect(host.style.height).toBe("auto");                          // its own style is never written
    expect(document.activeElement).toBe(box);
  });
  it("out of edit (Esc): the text fades in, the field's copy (with its draft) fades out", () => {
    const { container } = mount();
    fireEvent.click(screen.getByRole("button", { name: /^摘要：旧的摘要/ }));
    const box = screen.getByRole("textbox", { name: "摘要" }) as HTMLInputElement;
    fireEvent.change(box, { target: { value: "草稿" } });
    calls = [];
    fireEvent.keyDown(box, { key: "Escape" });
    const text = screen.getByRole("button", { name: /^摘要：旧的摘要/ });
    expect(callOn(text)).toMatchObject({ kf: [{ opacity: 0 }, { opacity: 1 }], o: { duration: 120 } });
    const g = ghosts(container).filter((x) => x.classList.contains("inline-edit"));
    expect(g).toHaveLength(1);
    expect(g[0].querySelector("input")!.value).toBe("草稿");
  });
  it("interruptible: a switch back mid-tween cancels it and tweens from the height seen; the style is left as it was", () => {
    const { container } = mount();
    const host = container.querySelector<HTMLElement>(".host")!;
    fireEvent.click(screen.getByRole("button", { name: /^摘要：旧的摘要/ }));
    const first = tweens(host)[0];
    host.dataset.seen = "30";                                        // halfway, as seen while the tween runs
    vi.mocked(first.cancel).mockImplementation(() => { delete host.dataset.seen; });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "摘要" }), { key: "Escape" });
    expect(first.cancel).toHaveBeenCalled();
    expect(tweens(host).at(-1)!.kf).toEqual({ height: ["30px", "20px"] });
    expect(host.style.height).toBe("auto");
  });
  it("N6 item 4: the parent is clipped while its height tweens (the taller field never spills over the next row), then its own overflow is back", async () => {
    const { container } = render(<div className="host" style={{ overflowX: "visible", overflowY: "visible" }}><InlineEdit value="旧的摘要" ariaLabel="摘要" onSave={async () => {}} /></div>);
    const host = container.querySelector<HTMLElement>(".host")!;
    fireEvent.click(screen.getByRole("button", { name: /^摘要：旧的摘要/ }));
    const tw = tweens(host)[0];
    expect(host.style.overflowY).toBe("clip");
    expect(host.style.overflowX).toBe("visible");                     // N6 review L1: only the vertical axis (overhang kept)
    await act(async () => { tw.done(); await Promise.resolve(); await Promise.resolve(); });
    expect(host.style.overflowY).toBe("visible");
    expect(host.style.overflowX).toBe("visible");
  });
  it("N6 item 4: switched back mid-tween: clipped through both tweens (the cancelled one restores nothing), then back once the last ends", async () => {
    const { container } = render(<div className="host" style={{ overflowX: "visible", overflowY: "visible" }}><InlineEdit value="旧的摘要" ariaLabel="摘要" onSave={async () => {}} /></div>);
    const host = container.querySelector<HTMLElement>(".host")!;
    fireEvent.click(screen.getByRole("button", { name: /^摘要：旧的摘要/ }));
    const first = tweens(host)[0];
    host.dataset.seen = "30";
    vi.mocked(first.cancel).mockImplementation(() => { delete host.dataset.seen; first.fail(); });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "摘要" }), { key: "Escape" });
    expect(first.cancel).toHaveBeenCalled();
    const second = tweens(host).at(-1)!;
    expect(second).not.toBe(first);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });   // the cancelled tween's rejection lands
    expect(host.style.overflowY).toBe("clip");
    await act(async () => { second.done(); await Promise.resolve(); await Promise.resolve(); });
    expect(host.style.overflowY).toBe("visible");
  });
  it("N6 item 4: a tween cancelled from outside (no tween after it) gives the parent its overflow back", async () => {
    const { container } = render(<div className="host" style={{ overflowX: "visible", overflowY: "visible" }}><InlineEdit value="旧的摘要" ariaLabel="摘要" onSave={async () => {}} /></div>);
    const host = container.querySelector<HTMLElement>(".host")!;
    fireEvent.click(screen.getByRole("button", { name: /^摘要：旧的摘要/ }));
    await act(async () => { tweens(host)[0].fail(); await Promise.resolve(); await Promise.resolve(); });
    expect(host.style.overflowY).toBe("visible");
  });
  it("N6 review L2: a parent that already scrolls is left alone — no inline overflow written, its scrollTop kept; the height still tweens", async () => {
    const { container } = render(<div className="host" style={{ overflowY: "auto" }}><InlineEdit value="旧的摘要" ariaLabel="摘要" onSave={async () => {}} /></div>);
    const host = container.querySelector<HTMLElement>(".host")!;
    host.scrollTop = 40;
    fireEvent.click(screen.getByRole("button", { name: /^摘要：旧的摘要/ }));
    const tw = tweens(host)[0];
    expect(tw).toBeDefined();
    expect(host.getAttribute("style")).toBe("overflow-y: auto;");      // nothing else written inline (no clip on any axis)
    expect(host.scrollTop).toBe(40);
    await act(async () => { tw.done(); await Promise.resolve(); await Promise.resolve(); });
    expect(host.getAttribute("style")).toBe("overflow-y: auto;");
    expect(host.scrollTop).toBe(40);
  });
  it("reduced motion: switches at once — no fade, no copy, no tween", () => {
    setReducedSource(() => true);
    const { container } = mount();
    fireEvent.click(screen.getByRole("button", { name: /^摘要：旧的摘要/ }));
    expect(calls).toHaveLength(0);
    expect(ghosts(container)).toHaveLength(0);
  });
});

describe("「更新中」 (§9: in with the board's short entrance, out as a fade over quick)", () => {
  let frames: FrameRequestCallback[] = [];
  beforeEach(() => {
    frames = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });
  const paint = () => frames.splice(0).forEach((f) => f(0));
  const mount = (on: boolean) => <V2TestProvider lang="zh"><div className="row"><Updating on={on} /><span className="grow" /></div></V2TestProvider>;
  it("off: the live region goes at once; a copy (no role) fades over quick where it was", async () => {
    const { container, rerender } = render(mount(true));
    expect(screen.getByRole("status")).toBeTruthy();
    act(() => paint());
    rerender(mount(false));
    expect(screen.queryByRole("status")).toBeNull();
    expect(container.querySelector("[role=status]")).toBeNull();
    const g = ghosts(container);
    expect(g).toHaveLength(1);
    expect(g[0].parentElement!.classList.contains("row")).toBe(true);
    expect(callOn(g[0])).toMatchObject({ kf: [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "none" }], o: { duration: 180 } });
    await settle();
    expect(ghosts(container)).toHaveLength(0);
  });
  it("gone before its first frame (never painted): no copy", () => {
    const { container, rerender } = render(mount(true));
    rerender(mount(false));
    expect(ghosts(container)).toHaveLength(0);
  });
  it("reduced motion: off is instant", () => {
    setReducedSource(() => true);
    const { container, rerender } = render(mount(true));
    act(() => paint());
    rerender(mount(false));
    expect(ghosts(container)).toHaveLength(0);
  });
});

describe("ghostAt — a copy never speaks (review L5)", () => {
  it("drops role=status / alert and aria-live from the copy and everything inside it; other roles stay", () => {
    const host = document.createElement("div"), el = document.createElement("div");
    el.setAttribute("role", "status");
    el.innerHTML = `<span role="alert">x</span><span aria-live="polite">y</span><span role="img" aria-label="b">z</span>`;
    host.appendChild(el); document.body.appendChild(host);
    ghostAt(el, 180);
    const g = host.querySelector<HTMLElement>("[data-ghost]")!;
    expect(g.hasAttribute("role")).toBe(false);
    expect(g.querySelector("[role=alert], [role=status], [aria-live]")).toBeNull();
    expect(g.querySelector("[role=img]")).not.toBeNull();
    host.remove();
  });
});

describe("说明 chapter jumps (§9: smooth, instant under reduced motion)", () => {
  const into = Element.prototype.scrollIntoView;
  afterEach(() => { Element.prototype.scrollIntoView = into; });
  it.each([[false, "smooth"], [true, "auto"]] as const)("reduced %s → behavior %s", async (red, behavior) => {
    setReducedSource(() => red);
    const spy = vi.fn();
    Element.prototype.scrollIntoView = spy;
    render(<V2TestProvider lang="zh"><UsagePage /></V2TestProvider>);
    const toc = screen.getByRole("navigation", { name: STRINGS["us.toc"].zh });
    await waitFor(() => expect(within(toc).getAllByRole("button").length).toBeGreaterThan(1));
    fireEvent.click(within(toc).getAllByRole("button")[1]);
    expect(spy).toHaveBeenCalledWith({ block: "start", behavior });
  });
});

describe("TaskBadge (§9: the bitmap fades in over tap when it lands; a cached one does not)", () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage() {} } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,AAAA");
    Object.defineProperty(HTMLImageElement.prototype, "decode", { configurable: true, value: () => Promise.resolve() });
  });
  afterEach(async () => {
    delete (HTMLImageElement.prototype as { decode?: unknown }).decode;
    (await import("../../src/badge/cache")).__resetBadgeCacheForTests();
  });
  it("placeholder → bitmap: one fade on the image; a second badge of the same key paints at once, no fade", async () => {
    const { container } = render(<Badge spec={{ id: "T20261001-01" }} height={18} alt="a" />);
    await waitFor(() => expect(container.querySelector("img")).not.toBeNull());
    const img = container.querySelector("img")!;
    expect(calls.filter((c) => c.el === img)).toEqual([expect.objectContaining({ kf: [{ opacity: 0 }, { opacity: 1 }], o: expect.objectContaining({ duration: 120 }) })]);
    const again = render(<Badge spec={{ id: "T20261001-01" }} height={18} alt="b" />);
    expect(callOn(again.container.querySelector("img"))).toBeUndefined();
  });
  it("reduced motion: the bitmap appears at once", async () => {
    setReducedSource(() => true);
    const { container } = render(<Badge spec={{ id: "T20261001-02" }} height={18} alt="c" />);
    await waitFor(() => expect(container.querySelector("img")).not.toBeNull());
    await act(async () => {});
    expect(calls).toHaveLength(0);
  });
});
