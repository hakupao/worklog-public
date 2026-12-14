import { describe, expect, it } from "vitest";
import { brighten, glowLevel, GLOW_STEPS, GLOW_WHITE } from "../../src/led/glow";

// motion r2b 设计 §4.3 / §13 第 1 条: DUR.glow 2000 with EASE.inOut, in 16 steps
describe("glowLevel (设计 §4.3)", () => {
  it("starts full and ends at 0", () => {
    expect(glowLevel(0, 2000)).toBe(1);
    expect(glowLevel(2000, 2000)).toBe(0);
    expect(glowLevel(2600, 2000)).toBe(0);
  });
  it("inOut: still full at 400ms, half at 1000ms, at most 1/8 by 1400ms", () => {
    expect(glowLevel(400, 2000)).toBe(1);
    expect(glowLevel(1000, 2000)).toBe(0.5);
    expect(glowLevel(1400, 2000)).toBeLessThanOrEqual(0.125);
  });
  it("never rises over [0, T], in whole 1/16 steps", () => {
    let prev = Infinity;
    for (let i = 0; i < 50; i++) {
      const k = glowLevel((i / 49) * 2000, 2000);
      expect(k).toBeLessThanOrEqual(prev);
      expect(Number.isInteger(k * GLOW_STEPS)).toBe(true);
      prev = k;
    }
  });
});

describe("brighten (设计 §4.3)", () => {
  it("k = 1 moves every channel 60% of the way to 255", () => {
    const out = brighten("#ffad3a", 1);
    const ch = (s: string, i: number) => parseInt(s.slice(1 + 2 * i, 3 + 2 * i), 16);
    for (const [i, v] of [0xff, 0xad, 0x3a].entries()) expect(ch(out, i)).toBe(Math.round(v + (255 - v) * GLOW_WHITE));
    expect(out).toBe("#ffdeb0");
  });
  it("k = 0 is the colour itself", () => { expect(brighten("#ffad3a", 0)).toBe("#ffad3a"); });
  it("the same arguments give the same string (cached)", () => {
    const a = brighten("#30d158", 0.5);
    expect(brighten("#30d158", 0.5)).toBe(a);
  });
  it("a colour that is not #rrggbb comes back as it is", () => { expect(brighten("rgba(1,2,3,.5)", 1)).toBe("rgba(1,2,3,.5)"); });
});
