import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isHeld, langHold, langHoldArm, langHoldBegin, langHolding, langRelease, langUnhold } from "../../src/motion/langHold";
import { setFetchingSource } from "../../src/motion/settle";
import { setReducedSource } from "../../src/motion/tokens";

const frame = () => vi.advanceTimersByTimeAsync(17);
beforeEach(() => { vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"] }); });
afterEach(() => { langRelease(); vi.useRealTimers(); });

describe("language hold (§6 second wave), driven by settle", () => {
  it("not armed: idle frames do not release it", async () => {
    setFetchingSource(() => 0);
    langHoldBegin();
    const run = vi.fn<(flush: boolean) => void>();
    langHold({}, run);
    await vi.advanceTimersByTimeAsync(1500);
    expect(langHolding()).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });

  it("armed, the scope back to 0 → released a frame later; a newer paint replaces the parked one", async () => {
    let n = 0; setFetchingSource(() => n);
    const order: string[] = [];
    langHoldBegin();
    const k1 = {}, k2 = {};
    langHold(k1, () => order.push("a"));
    langHold(k1, () => order.push("a2"));
    langHold(k2, () => order.push("b"));
    langHoldArm();
    n = 1; await frame(); await frame();
    expect(langHolding()).toBe(true);
    n = 0; await frame();
    expect(langHolding()).toBe(true);                 // quiet for one frame first
    await frame(); await frame();
    expect(langHolding()).toBe(false);
    expect(order).toEqual(["a2", "b"]);
    expect(isHeld(k1)).toBe(false);
  });

  it("a second switch while held: the first round's paints run at once (flush), the new round waits for its own settle", async () => {
    let n = 0; setFetchingSource(() => n);
    langHoldBegin();
    const r1 = vi.fn<(flush: boolean) => void>();
    langHold({}, r1);
    langHoldBegin();
    expect(r1).toHaveBeenCalledTimes(1);
    expect(r1).toHaveBeenCalledWith(true);
    expect(langHolding()).toBe(true);                 // the new round
    const r2 = vi.fn<(flush: boolean) => void>();
    langHold({}, r2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(r2).not.toHaveBeenCalled();                // not armed yet; the first round's settle is gone
    langHoldArm(); n = 1; await frame();
    n = 0; await frame(); await frame(); await frame();
    expect(r2).toHaveBeenCalledTimes(1);
    expect(r2).toHaveBeenCalledWith(false);
    expect(r1).toHaveBeenCalledTimes(1);
  });

  it("the cap (3000ms) always releases", async () => {
    setFetchingSource(() => 1);                       // a fetch that never finishes
    langHoldBegin(); langHoldArm();
    const run = vi.fn<(flush: boolean) => void>();
    langHold({}, run);
    await vi.advanceTimersByTimeAsync(2990);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20);
    expect(run).toHaveBeenCalledTimes(1);
    expect(langHolding()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("unhold drops a board's paint (an unmounted board); arm without a round does nothing", async () => {
    langHoldArm();
    expect(langHolding()).toBe(false);
    langHoldBegin();
    const k = {}, run = vi.fn<(flush: boolean) => void>();
    langHold(k, run); langUnhold(k);
    langRelease();
    expect(run).not.toHaveBeenCalled();
  });

  it("reduced motion: no round, nothing held", () => {
    setReducedSource(() => true);
    langHoldBegin();
    expect(langHolding()).toBe(false);
  });
});
