import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyCanvases, ghostOut } from "../../src/motion/ghost";
import { osReduced, setReducedSource } from "../../src/motion/tokens";

/** Element.animate stub: each call returns an animation whose `finished` the test resolves. */
let finish: (() => void)[] = [];
beforeEach(() => {
  finish = [];
  (Element.prototype as unknown as { animate: unknown }).animate = vi.fn(() => {
    let r!: () => void; const finished = new Promise<void>((res) => { r = res; }); finish.push(r);
    return { finished };
  });
});
afterEach(() => { delete (Element.prototype as unknown as { animate?: unknown }).animate; setReducedSource(osReduced); document.body.innerHTML = ""; });

const pop = () => {
  const el = document.createElement("div"); el.id = "pop"; el.className = "ov-pop"; el.style.left = "40px";
  el.innerHTML = `<span id="opt-1">a</span><canvas></canvas>`;
  document.body.appendChild(el);
  return el;
};

describe("ghostOut — a popover's last frame fades out after it unmounts (T1)", () => {
  it("adds an inert, aria-hidden, id-less copy that is removed when its fade ends", async () => {
    const el = pop();
    ghostOut(el); el.remove();
    const g = document.body.querySelector<HTMLElement>(".ov-pop")!;
    expect(g).not.toBeNull();
    expect(g.getAttribute("aria-hidden")).toBe("true");
    expect(g.hasAttribute("inert")).toBe(true);
    expect(g.id).toBe("");
    expect(g.querySelector("[id]")).toBeNull();
    expect(g.style.left).toBe("40px");                       // lands where the popover was
    expect(g.querySelector("span")!.style.animation).toBe("none");
    expect(Element.prototype.animate).toHaveBeenCalledWith([{ opacity: 1 }, { opacity: 0 }], expect.objectContaining({ duration: 120 }));
    finish[0](); await Promise.resolve(); await Promise.resolve();
    expect(document.body.querySelector(".ov-pop")).toBeNull();
  });
  it("does nothing under reduced motion", () => {
    setReducedSource(() => true);
    const el = pop(); ghostOut(el); el.remove();
    expect(document.body.children.length).toBe(0);
    expect(Element.prototype.animate).not.toHaveBeenCalled();
  });
  it("copyCanvases sizes the copy's canvases like the source's", () => {
    const a = document.createElement("div"), b = document.createElement("div");
    a.innerHTML = `<canvas width="30" height="12"></canvas><canvas width="8" height="4"></canvas>`;
    b.innerHTML = `<canvas></canvas><canvas></canvas>`;
    copyCanvases(a, b);
    expect([...b.querySelectorAll("canvas")].map((c) => [c.width, c.height])).toEqual([[30, 12], [8, 4]]);
  });
});
