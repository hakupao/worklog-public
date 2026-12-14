import { describe, expect, it, vi } from "vitest";
import { rippleMs, setOrigin } from "../../src/motion/ripple";
import { setSpeedSource } from "../../src/motion/tokens";

const at = (left: number, top: number) => {
  const el = document.createElement("div");
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({ left, top, width: 0, height: 0, right: left, bottom: top, x: left, y: top, toJSON() {} } as DOMRect);
  return el;
};
const diag = () => Math.hypot(window.innerWidth, window.innerHeight);

describe("rippleMs (§6): distance from the clicked key over the viewport diagonal × 600ms × k", () => {
  it("measures from the origin, scales with k and the speed", () => {
    setOrigin({ x: 0, y: 0 });
    expect(rippleMs(at(0, 0), 1)).toBe(0);
    expect(rippleMs(at(300, 400), 1)).toBeCloseTo((500 / diag()) * 600);
    expect(rippleMs(at(300, 400), 0.5)).toBeCloseTo((500 / diag()) * 300);
    setSpeedSource(() => 2);
    expect(rippleMs(at(300, 400), 1)).toBeCloseTo((500 / diag()) * 300);
  });
  it("capped at the viewport diagonal: a board far below the fold waits at most 600ms × k", () => {
    setOrigin({ x: 0, y: 0 });
    expect(rippleMs(at(0, 7000), 1)).toBe(600);
    expect(rippleMs(at(0, 7000), 0.5)).toBe(300);
    expect(rippleMs(at(window.innerWidth, window.innerHeight), 1)).toBeCloseTo(600);
  });
  it("no origin: from the left edge's middle", () => {
    setOrigin(null);
    expect(rippleMs(at(0, window.innerHeight / 2), 1)).toBe(0);
  });
});
