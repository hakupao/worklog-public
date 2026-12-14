import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setFetchingSource, settle } from "../../src/motion/settle";
import { osReduced, setReducedSource } from "../../src/motion/tokens";

beforeEach(() => { vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"] }); });
afterEach(() => { vi.useRealTimers(); setFetchingSource(() => 0); setReducedSource(osReduced); });

describe("settle — the data a trigger asked for has landed (§4)", () => {
  it("does not end while unarmed: fetching stays 0", async () => {
    let n = 0; setFetchingSource(() => n);
    const h = settle();
    await vi.advanceTimersByTimeAsync(1500);
    expect(h.ended).toBe(false);                 // 900 已过，但从未看到查询发出
    await vi.advanceTimersByTimeAsync(1600);
    expect(h.ended).toBe(true);                  // cap 3000
  });
  it("armed by a fetch, ends one frame after it drops to 0 (not before minMs)", async () => {
    let n = 0; setFetchingSource(() => n);
    const h = settle();
    n = 2; await vi.advanceTimersByTimeAsync(50);
    n = 0; await vi.advanceTimersByTimeAsync(400);
    expect(h.ended).toBe(false);                 // < 900
    await vi.advanceTimersByTimeAsync(520);
    expect(h.ended).toBe(true);
  });
  it("a fetch still running at minMs holds it; it ends a frame after the fetch does", async () => {
    let n = 1; setFetchingSource(() => n);
    const h = settle();
    await vi.advanceTimersByTimeAsync(1200);
    expect(h.ended).toBe(false);
    n = 0; await vi.advanceTimersByTimeAsync(1);
    expect(h.ended).toBe(false);                 // the one frame after quiet has not run yet
    await vi.advanceTimersByTimeAsync(40);
    expect(h.ended).toBe(true);
  });
  it("ends at the cap even while a fetch never finishes; done resolves", async () => {
    setFetchingSource(() => 1);
    const h = settle();
    let resolved = false; void h.done.then(() => { resolved = true; });
    await vi.advanceTimersByTimeAsync(2990);
    expect(h.ended).toBe(false);
    await vi.advanceTimersByTimeAsync(20);
    expect(h.ended).toBe(true);
    expect(resolved).toBe(true);
  });
  it("arm() arms without seeing a fetch; scope reaches the source", async () => {
    const seen: string[] = [];
    setFetchingSource((s) => { seen.push(s); return 0; });
    const h = settle({ scope: "lang", minMs: 0 });
    h.arm();
    expect(h.ended).toBe(false);
    await vi.advanceTimersByTimeAsync(40);
    expect(h.ended).toBe(true);
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen)).toEqual(new Set(["lang"]));
  });
  it("cancel() ends at once; reduced() ends at once", async () => {
    setFetchingSource(() => 1);
    const h = settle();
    h.cancel();
    expect(h.ended).toBe(true);
    await h.done;
    setReducedSource(() => true);
    const r = settle();
    expect(r.ended).toBe(true);
    await r.done;
  });
});

describe("inIntentScope (api/settleScope)", () => {
  it("leaves out prefs, the machine-run poll and the report composer", async () => {
    const { inIntentScope } = await import("../../src/api/settleScope");
    const q = (...k: unknown[]) => ({ queryKey: k });
    expect(inIntentScope(q("prefs"))).toBe(false);
    expect(inIntentScope(q("machines", "runs"))).toBe(false);
    expect(inIntentScope(q("compose", "2026-W45", "ja"))).toBe(false);
    expect(inIntentScope(q("machines"))).toBe(true);
    expect(inIntentScope(q("timeline", "2026-W45"))).toBe(true);
  });
});

describe("settle defaults are tokens", () => {
  it("SETTLE holds the 900 / 3000 the design names, and the composer intents' 1500 cap (M3 review)", async () => {
    const { SETTLE } = await import("../../src/motion/tokens");
    expect(SETTLE).toEqual({ min: 900, cap: 3000, compose: 1500 });
  });
});
