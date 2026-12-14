import { afterEach, describe, expect, it } from "vitest";
import { __resetLayersForTests, isTopLayer, pushLayer, topLayer } from "../../src/ui/ov/layers";

afterEach(() => __resetLayersForTests());

describe("overlay layer stack", () => {
  it("the last pushed is on top; popping it hands the top back", () => {
    const a = document.createElement("div"), b = document.createElement("div");
    expect(topLayer()).toBeNull();
    const popA = pushLayer(a);
    const popB = pushLayer(b);
    expect(isTopLayer(b)).toBe(true);
    expect(isTopLayer(a)).toBe(false);
    expect(topLayer()).toBe(b);
    popB();
    expect(isTopLayer(a)).toBe(true);
    popA();
    expect(topLayer()).toBeNull();
  });
  it("a pop out of order removes only that layer, and a second pop is a no-op", () => {
    const a = document.createElement("div"), b = document.createElement("div");
    const popA = pushLayer(a), popB = pushLayer(b);
    popA(); popA();
    expect(topLayer()).toBe(b);
    popB();
    expect(topLayer()).toBeNull();
  });
});
