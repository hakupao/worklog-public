import { afterEach, describe, expect, it, vi } from "vitest";
import { __resetPerfForTests, degrade } from "../../src/motion/perf";

const search = (q: string) => { history.replaceState(null, "", `${location.pathname}${q}`); __resetPerfForTests(); };
const cores = (n: number) => vi.spyOn(navigator, "hardwareConcurrency", "get").mockReturnValue(n);
afterEach(() => { search(""); localStorage.clear(); vi.restoreAllMocks(); });

describe("degrade — the per-device fallback level (§12)", () => {
  it("?degrade=2 is kept on the device after the parameter goes", () => {
    search("?degrade=2");
    expect(degrade()).toBe(2);
    expect(localStorage.getItem("wl-degrade")).toBe("2");
    search("");
    expect(degrade()).toBe(2);
  });
  it("an empty ?degrade= drops the key; the level then follows the core count", () => {
    search("?degrade=3");
    search("?degrade=");
    expect(localStorage.getItem("wl-degrade")).toBeNull();
    cores(4); expect(degrade()).toBe(1);
    vi.restoreAllMocks(); cores(8); expect(degrade()).toBe(0);
  });
  it("a bad value is ignored", () => {
    search("?degrade=7");
    expect(localStorage.getItem("wl-degrade")).toBeNull();
  });
  it("storage that throws never throws out of degrade()", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("denied"); });
    cores(2);
    expect(degrade()).toBe(1);
  });
});
