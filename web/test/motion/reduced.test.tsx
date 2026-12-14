import { fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClientProvider } from "@tanstack/react-query";
import { createQueryClient } from "../../src/api/queries";
import { App } from "../../src/App";
import MobileApp from "../../src/m/MobileApp";
import { DEFAULT_PREFS } from "../../src/prefs/defaults";
import type { Prefs } from "../../src/prefs/types";
import { reducedMotion } from "../../src/led/motion";
import { reducedMotion as mReduced } from "../../src/m/motion";
import { exitMs, usePresence } from "../../src/ui/ov/presence";
import { isOpening } from "../../src/motion/intent";
import { d } from "../../src/motion/tokens";
import { Board } from "../../src/led/board";

/** The app as it runs (App → V2App / MobileApp with their layout effects), prefs answered (a PUT echoed) by a stubbed fetch; list
 *  endpoints get [], every other /api/ call an empty object. */
function serve(prefs: Prefs) {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : String(input);
    if (init?.method === "PUT" && url.startsWith("/api/prefs")) return new Response(String(init.body), { status: 200 });   // the saved copy
    const list = /^\/api\/(machines|requesters|tasks|sessions|plan-items|reviews)\b/.test(url) && !url.startsWith("/api/tasks/");
    return new Response(JSON.stringify(url.startsWith("/api/prefs") ? prefs : list ? [] : {}), { status: 200 });
  }));
}

const noOsReduce = () => vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }));

afterEach(() => {
  vi.unstubAllGlobals();
  window.location.hash = "";
  localStorage.clear();
});

const html = () => document.documentElement;

describe("V2App writes the speed-scaled duration variables on <html>", () => {
  it("120ms at 1×, 240ms at 0.5×, removed on unmount", async () => {
    window.history.replaceState(null, "", "#/v2/usage");
    serve({ ...DEFAULT_PREFS, speed: 1 });
    const a = render(<App />);
    await waitFor(() => expect(html().style.getPropertyValue("--d-tap")).toBe("120ms"));
    a.unmount();
    expect(html().style.getPropertyValue("--d-tap")).toBe("");
    localStorage.clear();
    serve({ ...DEFAULT_PREFS, speed: 0.5 });
    const b = render(<App />);
    await waitFor(() => expect(html().style.getPropertyValue("--d-tap")).toBe("240ms"));
    expect(html().style.getPropertyValue("--d-slow")).toBe("840ms");
    b.unmount();
  });
  it("unmount hands the speed back (d() unscaled) and ends the opening", async () => {
    window.history.replaceState(null, "", "#/v2/usage");
    serve({ ...DEFAULT_PREFS, speed: 0.25 });
    const { unmount } = render(<App />);
    await waitFor(() => expect(html().style.getPropertyValue("--d-tap")).toBe("480ms"));
    expect(d(100)).toBe(400);
    expect(isOpening()).toBe(true);
    unmount();
    expect(d(100)).toBe(100);
    expect(isOpening()).toBe(false);
  });
  it("follows a live speed change from the settings page", async () => {
    window.history.replaceState(null, "", "#/v2/settings");
    serve({ ...DEFAULT_PREFS, speed: 1 });
    const { unmount } = render(<App />);
    await waitFor(() => expect(html().style.getPropertyValue("--d-tap")).toBe("120ms"));
    fireEvent.click(await screen.findByRole("button", { name: "0.5×" }));
    await waitFor(() => expect(html().style.getPropertyValue("--d-tap")).toBe("240ms"));
    unmount();
  });
});

describe("prefs.anim — the 动效 switch through one injected reduced() (§10)", () => {
  it("desktop: off puts rm on <html>, reducedMotion() answers true and overlays unmount at once", async () => {
    noOsReduce();
    window.history.replaceState(null, "", "#/v2/usage");
    serve({ ...DEFAULT_PREFS, anim: "off" });
    const { unmount } = render(<App />);
    await waitFor(() => expect(html().classList.contains("rm")).toBe(true));
    expect(reducedMotion()).toBe(true);
    expect(exitMs("omote")).toBeGreaterThan(0);                      // a length still exists; the hold is what drops
    const p = renderHook(({ open }) => usePresence(open, exitMs("omote")), { initialProps: { open: true } });
    p.rerender({ open: false });
    expect(p.result.current.mounted).toBe(false);
    unmount();
    expect(html().classList.contains("rm")).toBe(false);
    expect(reducedMotion()).toBe(false);                            // the source goes back to the system setting
  });
  it("desktop: the switch turned off later re-clips every crawling line (V2App → marqueeResync, r2b 设计 §6.5)", async () => {
    noOsReduce();
    window.history.replaceState(null, "", "#/v2/usage");
    const prefs = { ...DEFAULT_PREFS, anim: "on" as const };
    serve(prefs);
    const crawl = vi.spyOn(Board.prototype, "crawl");
    const { unmount } = render(<App />);
    await waitFor(() => expect(crawl).toHaveBeenCalled());          // the usage page's chapter keys are <Led clip>
    const boards = () => crawl.mock.contexts as Board[], auto = (b: Board) => (b as unknown as { auto: boolean }).auto;
    expect(boards().some(auto)).toBe(true);
    (prefs as { anim: string }).anim = "off";                      // changed on another device: the next prefs answer
    const t = Date.now() + 120_000;                                  // past prefs' staleTime: a focus refetches it
    vi.spyOn(Date, "now").mockImplementation(() => t);
    window.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(html().classList.contains("rm")).toBe(true));
    expect(boards().filter(auto)).toEqual([]);
    unmount();
  });
  it("desktop: on (system not reducing) → no rm, reducedMotion() false", async () => {
    noOsReduce();
    window.history.replaceState(null, "", "#/v2/usage");
    serve({ ...DEFAULT_PREFS, anim: "on" });
    const { unmount } = render(<App />);
    await waitFor(() => expect(html().style.getPropertyValue("--d-tap")).toBe("120ms"));
    expect(html().classList.contains("rm")).toBe(false);
    expect(reducedMotion()).toBe(false);
    unmount();
  });
  it("phone: off puts rm on <html> too; without matchMedia the phone still reads reduced (jsdom semantics kept)", async () => {
    noOsReduce();
    window.history.replaceState(null, "", "#/m/now");
    // the phone shell's own test stub (test/m/MobileApp.test.tsx)
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      const url = String(u), json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
      if (url.startsWith("/api/prefs")) return json({ ...DEFAULT_PREFS, anim: "off" });
      if (url.startsWith("/api/weeks/")) return json({ week: "x", days: [], total_minutes: 0, unassigned: 0, hidden: 0 });
      if (url.startsWith("/api/day-plans/")) return json({ error: "no plan" }, 404);
      return json([]);
    }));
    const { unmount } = render(<QueryClientProvider client={createQueryClient()}><MobileApp /></QueryClientProvider>);
    await waitFor(() => expect(html().classList.contains("rm")).toBe(true));
    expect(mReduced()).toBe(true);
    unmount();
    expect(html().classList.contains("rm")).toBe(false);
    vi.stubGlobal("matchMedia", undefined);
    expect(mReduced()).toBe(true);
  });
  it("CSS: rm stops every animation and transition, desktop and phone", () => {
    expect(readFileSync("src/styles/v2.css", "utf8")).toContain("html.v2.rm *,html.v2.rm *::before,html.v2.rm *::after{animation:none!important;transition:none!important}");
    expect(readFileSync("src/m/styles/m.css", "utf8")).toContain("html.m.rm *,html.m.rm *::before,html.m.rm *::after{animation:none!important;transition:none!important}");
  });
});
