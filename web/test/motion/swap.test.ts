import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { swapIn } from "../../src/motion/swap";
import { osReduced, setReducedSource } from "../../src/motion/tokens";

let animate: ReturnType<typeof vi.fn>;
beforeEach(() => { animate = vi.fn(); (Element.prototype as unknown as { animate: unknown }).animate = animate; });
afterEach(() => { delete (Element.prototype as unknown as { animate?: unknown }).animate; setReducedSource(osReduced); });
const el = () => document.createElement("div");
const first = () => (animate.mock.calls[0][0] as Keyframe[])[0];
const opts = () => animate.mock.calls[0][1] as KeyframeAnimationOptions;

describe("swapIn — a replacement's entrance (§4)", () => {
  it("表 without a direction: a 4px rise, delayed, DUR.base", () => {
    swapIn(el(), "omote", 0, 30);
    expect(first()).toEqual({ opacity: 0, transform: "translateY(4px)" });
    expect(opts()).toMatchObject({ delay: 30, duration: 260, fill: "backwards" });
  });
  it("with a direction: from dir × 16px sideways, either world", () => {
    swapIn(el(), "ura", -1);
    expect(first()).toEqual({ opacity: 0, transform: "translateX(-16px)" });
    animate.mockClear();
    swapIn(el(), "omote", 1, 0, "board");
    expect(first()).toEqual({ opacity: 0, transform: "translateX(16px)" });
  });
  it("里 board without a direction: no element animation (the board rolls in itself)", () => {
    swapIn(el(), "ura", 0, 0, "board");
    expect(animate).not.toHaveBeenCalled();
  });
  it("里 plain element without a direction: an opacity fade, no transform", () => {
    swapIn(el(), "ura", 0);
    expect(first()).toEqual({ opacity: 0 });
  });
  it("reduced motion: nothing", () => {
    setReducedSource(() => true);
    swapIn(el(), "omote", 1);
    expect(animate).not.toHaveBeenCalled();
  });
});
