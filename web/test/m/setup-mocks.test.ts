import { describe, expect, it, vi } from "vitest";

// N5 review LOW-6 (failures/step_25_attempt_1.md): test/setup.ts resets the phone's motion modules after every test.
// A test file that stands one of them in with a factory vi.mock gets a stand-in without the reset, and vitest throws
// on reading an export the factory did not define, so `?.()` is too late: setup must ask with `in` first. These
// stand-ins define nothing; if setup reads a missing export, its afterEach throws and these tests fail.
vi.mock("../../src/m/anim/page", () => ({}));
vi.mock("../../src/m/theme", () => ({}));
vi.mock("../../src/m/anim/lang", () => ({}));
vi.mock("../../src/m/anim/day", () => ({}));
vi.mock("../../src/m/ui/Seg", () => ({}));

describe("test/setup.ts with factory stand-ins of the phone motion modules", () => {
  it("the stand-in really throws on a missing export (what setup must not trigger)", async () => {
    const m = await import("../../src/m/anim/page");
    expect(() => (m as Record<string, unknown>).__resetPageAnimForTests).toThrow(/export is defined on the/);
  });
  it("a second test: setup's afterEach ran once between them without throwing", () => {
    expect(true).toBe(true);
  });
});
