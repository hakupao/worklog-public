import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePresence } from "../../src/ui/ov/presence";

const mm = (reduce: boolean) => vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduce && q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {} }));
beforeEach(() => { vi.useFakeTimers(); mm(false); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("usePresence", () => {
  it("enter → open; on close stays mounted in exit until exitMs has passed", () => {
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 300), { initialProps: { open: false } });
    expect(result.current.mounted).toBe(false);
    rerender({ open: true });
    expect(result.current).toEqual({ mounted: true, state: "enter" });
    act(() => { vi.advanceTimersByTime(50); });
    expect(result.current.state).toBe("open");
    rerender({ open: false });
    expect(result.current).toEqual({ mounted: true, state: "exit" });
    act(() => { vi.advanceTimersByTime(299); });
    expect(result.current.mounted).toBe(true);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current.mounted).toBe(false);
  });
  it("re-opening during exit cancels the unmount", () => {
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 300), { initialProps: { open: true } });
    rerender({ open: false });
    act(() => { vi.advanceTimersByTime(200); });
    rerender({ open: true });
    act(() => { vi.advanceTimersByTime(500); });
    expect(result.current).toEqual({ mounted: true, state: "open" });
  });
  it("reduced motion: unmounts at once", () => {
    mm(true);
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 450), { initialProps: { open: true } });
    rerender({ open: false });
    expect(result.current.mounted).toBe(false);
  });
});
