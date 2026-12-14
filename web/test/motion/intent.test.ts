import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activeIntent, beginOpening, isOpening, swapIntent } from "../../src/motion/intent";
import { setFetchingSource } from "../../src/motion/settle";
import { __resetMotionForTests } from "../../src/motion/testing";
import { pageMountedHere } from "../../src/motion/page";
import { rankDelay, SETTLE } from "../../src/motion/tokens";

beforeEach(() => { vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"] }); });
afterEach(() => { __resetMotionForTests(); vi.useRealTimers(); });

describe("swap intents and the app opening (§4)", () => {
  it("the newest intent replaces the last; it is gone once its settle ends", async () => {
    let n = 0; setFetchingSource(() => n);
    const a = swapIntent(1);
    expect(activeIntent()?.dir).toBe(1);
    const b = swapIntent(-1);
    expect(b.id).toBeGreaterThan(a.id);
    expect(activeIntent()).toBe(b);
    n = 1; await vi.advanceTimersByTimeAsync(100);
    n = 0; await vi.advanceTimersByTimeAsync(1000);
    expect(activeIntent()).toBeNull();
  });
  it("capMs: an unarmed intent ends at its own cap (the composer's 1500ms)", async () => {
    swapIntent(1, { capMs: SETTLE.compose });
    await vi.advanceTimersByTimeAsync(1450);
    expect(activeIntent()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(100);
    expect(activeIntent()).toBeNull();
  });
  it("end(): the trigger ends its own intent", () => {
    const it0 = swapIntent(-1);
    it0.end();
    expect(activeIntent()).toBeNull();
  });
  it("a page change ends the in-page intent of the page it left", () => {
    swapIntent(1);
    pageMountedHere("plan", "now");
    expect(activeIntent()).toBeNull();
  });
  it("a client-only trigger arms at once: ends at 900ms + 1 frame, not the 3000ms cap", async () => {
    swapIntent(0).arm();
    await vi.advanceTimersByTimeAsync(880);
    expect(activeIntent()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(60);
    expect(activeIntent()).toBeNull();
  });
  it("the opening lasts until its settle ends", async () => {
    let n = 0; setFetchingSource(() => n);
    beginOpening();
    expect(isOpening()).toBe(true);
    n = 3; await vi.advanceTimersByTimeAsync(300);
    expect(isOpening()).toBe(true);
    n = 0; await vi.advanceTimersByTimeAsync(700);
    expect(isOpening()).toBe(false);
  });
  it("__resetMotionForTests clears the intent, the opening and a queued rankDelay batch", async () => {
    swapIntent(1); beginOpening();
    const cb = vi.fn();
    rankDelay(document.createElement("div"), cb);
    __resetMotionForTests();
    expect(activeIntent()).toBeNull();
    expect(isOpening()).toBe(false);
    await vi.advanceTimersByTimeAsync(50);
    expect(cb).not.toHaveBeenCalled();
  });
});

describe("endOpening", () => {
  it("ends the opening and stops its polling", async () => {
    const { endOpening } = await import("../../src/motion/intent");
    beginOpening();
    expect(isOpening()).toBe(true);
    endOpening();
    expect(isOpening()).toBe(false);
  });
});
