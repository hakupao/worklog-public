import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../src/api/queries";
import MobileApp from "../../src/m/MobileApp";
import { __resetMobileOptOutForTests } from "../../src/m/route";
import { clearMobileBg, MOBILE_BG, nextChoice, paintMobileBg, readThemeChoice, resolveTheme, THEME_KEY, useMobileTheme } from "../../src/m/theme";
import { DUR } from "../../src/motion/tokens";
import { DEFAULT_PREFS } from "../../src/prefs/defaults";
import type { Prefs } from "../../src/prefs/types";
import { installAnim, uninstallAnim } from "./anim-env";

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

describe("m theme", () => {
  it("resolves system by the OS and cycles system → dark → light → system", () => {
    expect([resolveTheme("system", true), resolveTheme("system", false), resolveTheme("light", true), resolveTheme("dark", false)])
      .toEqual(["dark", "light", "light", "dark"]);
    expect([nextChoice("system"), nextChoice("dark"), nextChoice("light")]).toEqual(["dark", "light", "system"]);
  });
  it("reads only known values", () => {
    expect(readThemeChoice()).toBe("system");
    localStorage.setItem(THEME_KEY, "light"); expect(readThemeChoice()).toBe("light");
    localStorage.setItem(THEME_KEY, "neon"); expect(readThemeChoice()).toBe("system");
  });
  it("stores the choice; system removes the key", () => {
    const { result } = renderHook(() => useMobileTheme());
    expect(result.current.resolved).toBe("dark");          // jsdom has no matchMedia: treated as a dark OS
    act(() => result.current.setChoice("light"));
    expect(result.current.resolved).toBe("light");
    expect(localStorage.getItem(THEME_KEY)).toBe("light");
    act(() => result.current.setChoice("system"));
    expect(localStorage.getItem(THEME_KEY)).toBeNull();
  });
  it("theme without storage: still switches for this page", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    const { result } = renderHook(() => useMobileTheme());
    act(() => result.current.setChoice("light"));
    expect(result.current.resolved).toBe("light");
  });
});

describe("cold-start background", () => {
  it("paints the stored theme's colour under the page until html.m takes over", () => {
    localStorage.setItem(THEME_KEY, "dark"); paintMobileBg();
    expect(document.documentElement.style.backgroundColor).toBe("rgb(0, 0, 0)");
    localStorage.setItem(THEME_KEY, "light"); paintMobileBg();
    expect(document.documentElement.style.backgroundColor).toBe("rgb(242, 242, 247)");
    expect(MOBILE_BG.light).toBe("#f2f2f7");
    clearMobileBg(); expect(document.documentElement.style.backgroundColor).toBe("");
    localStorage.clear();
  });
});

describe("MT1 theme colour transition (设计 §4.3)", () => {
  // installAnim() makes the system light (matchMedia matches:false): every case sets the choice itself
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
  let prefs: Prefs = DEFAULT_PREFS;
  beforeEach(() => {
    installAnim();
    prefs = DEFAULT_PREFS;
    window.location.hash = "#/m/now";
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      const url = String(u);
      if (url.startsWith("/api/prefs")) return json(prefs);
      if (url.startsWith("/api/weeks/")) return json({ week: "x", days: [], total_minutes: 0, unassigned: 0, hidden: 0 });
      if (url.startsWith("/api/day-plans/")) return json({ error: "no plan" }, 404);
      return json([]);
    }));
  });
  afterEach(() => { vi.useRealTimers(); uninstallAnim(); localStorage.clear(); __resetMobileOptOutForTests(); window.location.hash = ""; });
  const html = () => document.documentElement;
  const app = () => render(<QueryClientProvider client={createQueryClient()}><MobileApp /></QueryClientProvider>);
  const settled = () => waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/prefs/), expect.anything()));
  const key = () => screen.getByRole("button", { name: /外观/ });

  it("the first render does not transition", async () => {
    localStorage.setItem(THEME_KEY, "dark");
    app();
    await settled();
    expect(html().dataset.mTheme).toBe("dark");
    expect(html().classList.contains("m-theming")).toBe(false);
  });
  it("a theme change puts .m-theming on <html>", async () => {
    localStorage.setItem(THEME_KEY, "dark");
    app();
    await settled();
    fireEvent.click(key());                                   // dark → light
    expect(html().dataset.mTheme).toBe("light");
    expect(html().classList.contains("m-theming")).toBe(true);
  });
  it(".m-theming goes after DUR.base; a second change restarts the wait", async () => {
    localStorage.setItem(THEME_KEY, "dark");
    app();
    await settled();
    vi.useFakeTimers();
    fireEvent.click(key());                                   // dark → light
    act(() => { vi.advanceTimersByTime(DUR.base - 60); });
    fireEvent.click(key());                                   // light → system (light here): no change, no restart
    fireEvent.click(key());                                   // system → dark
    expect(html().dataset.mTheme).toBe("dark");
    act(() => { vi.advanceTimersByTime(DUR.base - 1); });
    expect(html().classList.contains("m-theming")).toBe(true);
    act(() => { vi.advanceTimersByTime(1); });
    expect(html().classList.contains("m-theming")).toBe(false);
  });
  it("动效 off: a theme change never adds .m-theming", async () => {
    localStorage.setItem(THEME_KEY, "dark");
    prefs = { ...DEFAULT_PREFS, anim: "off" };
    app();
    await waitFor(() => expect(html().classList.contains("rm")).toBe(true));
    const seen: boolean[] = [];
    const mo = new MutationObserver(() => seen.push(html().classList.contains("m-theming")));
    mo.observe(html(), { attributes: true, attributeFilter: ["class"] });
    fireEvent.click(key());
    await act(async () => {});
    mo.disconnect();
    expect(html().dataset.mTheme).toBe("light");
    expect(html().classList.contains("m-theming")).toBe(false);
    expect(seen).not.toContain(true);
  });
  it("in m.css the .m-theming rule comes before the reduced-motion rules", () => {
    const css = readFileSync("src/m/styles/m.css", "utf8"), at = css.indexOf("html.m.m-theming");
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(css.indexOf("@media (prefers-reduced-motion"));
    expect(at).toBeLessThan(css.indexOf("html.m.rm *"));
  });
});
