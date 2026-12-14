import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { DEFAULT_PREFS } from "../src/prefs/defaults";
import { isWorldBusy, toggleWorld } from "../src/world/transitions";

const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
function stub(prefs = DEFAULT_PREFS) {
  const puts: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    const url = String(u);
    if (url.startsWith("/api/prefs")) {
      if (init?.method === "PUT") { const b = JSON.parse(String(init.body)); puts.push(b); return json(b); }
      return json(prefs);
    }
    if (url.startsWith("/api/machines")) return json([]);
    if (url.startsWith("/api/me")) return json({ kind: "user", email: "me@example.com" });
    return json([]);
  }));
  return puts;
}
// jsdom has no canvas 2D and prints "Not implemented" on every getContext call; answer null quietly.
beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null); });
afterEach(() => { vi.unstubAllGlobals(); window.location.hash = ""; localStorage.clear(); });

describe("App → V2App", () => {
  it("#/v2/settings mounts v2: html.v2, the world attribute, the html lang", async () => {
    stub();
    window.location.hash = "#/v2/settings";
    const { unmount } = render(<App />);
    await screen.findByRole("navigation", { name: "页面" }, { timeout: 5000 });
    const html = document.documentElement;
    expect(html.classList.contains("v2")).toBe(true);
    expect(html.dataset.world).toBe("ura");
    expect(html.lang).toBe("zh-CN");
    unmount();
    expect(html.classList.contains("v2")).toBe(false);
    expect(html.dataset.world).toBeUndefined();
  });

  it("#/v2/usage mounts the 说明 page: the guide under the header's title, its chapter keys, no h1", async () => {
    stub();
    window.location.hash = "#/v2/usage";
    const { container } = render(<App />);
    await screen.findByRole("navigation", { name: "章节" }, { timeout: 5000 });
    expect(container.querySelector(".us .us-doc h2")).not.toBeNull();
    expect(container.querySelector("h1")).toBeNull();
  });

  it("#/v2/timeline mounts the timeline and survives odd API answers", async () => {
    stub();                                  // every unknown URL answers [] — not the shapes the page expects
    window.location.hash = "#/v2/timeline";
    const { container, unmount } = render(<App />);
    await screen.findByRole("navigation", { name: "页面" }, { timeout: 5000 });
    await waitFor(() => expect(container.querySelector(".tl .tl-day")).not.toBeNull());   // no days to band: an empty board, no crash
    expect(container.querySelector(".tl")!.textContent).not.toContain("NaN");
    unmount();
  });

  it("#/v2/plan mounts the plan page and survives odd API answers", async () => {
    stub();                                  // every unknown URL answers [] — not the shapes the page expects
    window.location.hash = "#/v2/plan";
    const { container, unmount } = render(<App />);
    await screen.findByRole("navigation", { name: "页面" }, { timeout: 5000 });
    await waitFor(() => expect(container.querySelector(".pl .pl-day .sec")).not.toBeNull());
    expect(container.querySelector(".pl")!.textContent).not.toContain("NaN");
    unmount();
  });

  it("#/v2/report mounts the 週報 page and survives odd API answers", async () => {
    stub();                                  // every unknown URL answers [] — not the shapes the page expects
    window.location.hash = "#/v2/report";
    const { container, unmount } = render(<App />);
    await screen.findByRole("navigation", { name: "页面" }, { timeout: 5000 });
    await waitFor(() => expect(container.querySelector(".rp .rp-ctl")).not.toBeNull());
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector(".rp")!.textContent).not.toContain("NaN");
    unmount();
  });

  it("#/v2/stats mounts the 统计 page and survives odd API answers", async () => {
    stub();                                  // every unknown URL answers [] — not the shapes the page expects
    window.location.hash = "#/v2/stats";
    const { container, unmount } = render(<App />);
    await screen.findByRole("navigation", { name: "页面" }, { timeout: 5000 });
    await waitFor(() => expect(container.querySelector(".stp .st-ctl")).not.toBeNull());
    await waitFor(() => expect(container.querySelector(".stp [role=alert]")).not.toBeNull());   // [] is no dashboard: 重试, no crash
    expect(container.querySelector(".stp")!.textContent).not.toContain("NaN");
    unmount();
  });

  it("#/v2/now mounts the now page and survives odd API answers", async () => {
    stub();                                  // every unknown URL answers [] — not the shapes the page expects
    window.location.hash = "#/v2/now";
    const { container, unmount } = render(<App />);
    await screen.findByRole("navigation", { name: "页面" }, { timeout: 5000 });
    await waitFor(() => expect(container.querySelector(".now")).not.toBeNull());
    unmount();
  });

  it("?world=omote overrides for this view only and is never saved", async () => {
    const puts = stub();
    window.location.hash = "#/v2/settings?world=omote";
    render(<App />);
    await screen.findByRole("navigation", { name: "页面" }, { timeout: 5000 });
    await waitFor(() => expect(document.documentElement.dataset.world).toBe("omote"));
    expect(puts).toEqual([]);
  });

  it("?lang=ja switches the interface without saving", async () => {
    const puts = stub();
    window.location.hash = "#/v2/settings?lang=ja";
    render(<App />);
    expect(await screen.findByRole("navigation", { name: "ページ" }, { timeout: 5000 })).toBeTruthy();
    expect(document.documentElement.lang).toBe("ja");
    expect(puts).toEqual([]);
  });

  it("a language key on 设置: the [data-lang-fade] text is ghosted for the ripple (DL, 设计 §7.1); 动效 off: none", async () => {
    const proto = Element.prototype as unknown as { animate?: unknown };
    proto.animate = () => ({ finished: new Promise<void>(() => {}), cancel() {}, finish() {} });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 300, height: 40, left: 10, top: 10, right: 310, bottom: 50, x: 10, y: 10, toJSON() {} } as DOMRect);
    try {
      for (const anim of ["on", "off"] as const) {
        stub({ ...DEFAULT_PREFS, anim });
        window.location.hash = "#/v2/settings";
        const { unmount } = render(<App />);
        await screen.findByRole("navigation", { name: "页面" }, { timeout: 5000 });
        // the saved prefs are in (the 动效 key shows the saved choice)
        await waitFor(() => expect(screen.getByRole("button", { name: anim === "on" ? "开" : "关" })).toHaveAttribute("aria-pressed", "true"));
        const heads = document.querySelectorAll("h2.grp-h[data-lang-fade]").length;
        expect(heads).toBeGreaterThan(0);
        act(() => screen.getAllByRole("button", { name: "日本語" })[0].click());
        const ghosts = document.querySelectorAll("[data-ghost]").length;
        if (anim === "on") expect(ghosts).toBeGreaterThanOrEqual(heads);
        else expect(ghosts).toBe(0);
        unmount();
        localStorage.clear();
      }
    } finally { delete proto.animate; }
  });

  it("a language fade that throws: the language still switches, no ghost is left, the error is reported", async () => {
    const proto = Element.prototype as unknown as { animate?: unknown };
    proto.animate = () => { throw new Error("animate broke"); };
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 300, height: 40, left: 10, top: 10, right: 310, bottom: 50, x: 10, y: 10, toJSON() {} } as DOMRect);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      stub();
      window.location.hash = "#/v2/settings";
      render(<App />);
      await screen.findByRole("navigation", { name: "页面" }, { timeout: 5000 });
      act(() => screen.getAllByRole("button", { name: "日本語" })[0].click());
      await waitFor(() => expect(document.documentElement.lang).toBe("ja"));
      expect(document.querySelectorAll("[data-ghost]")).toHaveLength(0);
      expect(err.mock.calls.some((c) => String(c[1] ?? c[0]).includes("animate broke"))).toBe(true);
    } finally { delete proto.animate; }
  });

  it("an old-UI address followed from inside v2 lands on its v2 page", async () => {
    stub();
    window.location.hash = "#/v2/settings";
    render(<App />);
    await screen.findByRole("navigation", { name: "页面" }, { timeout: 5000 });
    await act(async () => { window.location.hash = "#/usage"; window.dispatchEvent(new HashChangeEvent("hashchange")); });
    await waitFor(() => expect(window.location.hash).toBe("#/v2/usage"));
    expect(await screen.findByRole("navigation", { name: "页面" }, { timeout: 5000 })).toBeTruthy();
    expect(document.documentElement.classList.contains("v2")).toBe(true);
  });

  it("dropping ?world= via replaceState + hashchange keeps the same page mounted", async () => {
    stub();
    window.location.hash = "#/v2/settings?world=omote";
    render(<App />);
    const nav = await screen.findByRole("navigation", { name: "页面" }, { timeout: 5000 });
    await act(async () => { history.replaceState(null, "", "#/v2/settings"); window.dispatchEvent(new HashChangeEvent("hashchange")); });
    expect(screen.getByRole("navigation", { name: "页面" })).toBe(nav);
    expect(document.documentElement.classList.contains("v2")).toBe(true);
  });

  it("W from ?world=omote: the hash override drops, the router does not apply the world while the toggle runs", async () => {
    const puts = stub({ ...DEFAULT_PREFS, worldFx: "ink" });
    window.location.hash = "#/v2/settings?world=omote";
    render(<App />);
    const nav = await screen.findByRole("navigation", { name: "页面" }, { timeout: 5000 });
    await waitFor(() => expect(document.documentElement.dataset.world).toBe("omote"));
    // a 2d context that accepts everything, and frames that only run when the test says so
    const ctx = new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ fontBoundingBoxAscent: 0, width: 0 }) : k === "getImageData" ? () => ({ data: new Uint8ClampedArray(4) }) : () => {}), set: () => true });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ctx) as never);
    Object.defineProperty(document, "fonts", { value: { ready: Promise.resolve() }, configurable: true });
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    // W3 runs inside a view transition (without one it switches directly); its update callback runs only when the
    // test says, so the toggle is held mid-flight
    let runCb!: () => void;
    const doc = document as unknown as { startViewTransition?: unknown }, html = document.documentElement as unknown as { animate?: unknown };
    doc.startViewTransition = (cb: () => Promise<void>) => {
      const done = new Promise<void>((r) => { runCb = r; }).then(cb);
      return { ready: done, finished: done, updateCallbackDone: done };
    };
    html.animate = () => ({});
    const changes: string[] = [];
    const on = (e: Event) => changes.push((e as CustomEvent).detail);
    document.addEventListener("worldchange", on);
    await act(async () => { screen.getByRole("button", { name: "切换表世界 / 里世界（W）" }).click(); });
    expect(window.location.hash).toBe("#/v2/settings");   // the override is gone ...
    expect(isWorldBusy()).toBe(true);                     // ... the toggle is mid-flight ...
    expect(changes).toEqual([]);                          // ... and nothing applied the world before ink's own callback
    let ran = false;
    for (let i = 0; i < 400 && isWorldBusy(); i++) await act(async () => {
      await new Promise((r) => setTimeout(r, 0));         // worldSettle's macrotask
      if (runCb && !ran) { expect(changes).toEqual([]); ran = true; runCb(); }   // still nothing before the callback
      frames.splice(0).forEach((f) => f(performance.now() + 5000));
    });
    expect(ran).toBe(true);
    delete doc.startViewTransition; delete html.animate;
    document.removeEventListener("worldchange", on);
    expect(isWorldBusy()).toBe(false);
    expect(changes).toEqual(["ura"]);                     // ink applied it once
    expect(document.documentElement.dataset.world).toBe("ura");
    expect(screen.getByRole("navigation", { name: "页面" })).toBe(nav);
    await waitFor(() => expect(puts.length).toBe(1));
    vi.restoreAllMocks();
    delete (document as unknown as { fonts?: unknown }).fonts;
  });

  it("after unmount a world toggle no longer persists to prefs", async () => {
    const puts = stub();
    window.location.hash = "#/v2/settings";
    const { unmount } = render(<App />);
    await screen.findByRole("navigation", { name: "页面" }, { timeout: 5000 });
    unmount();
    await act(async () => { await toggleWorld().catch(() => {}); });
    expect(puts).toEqual([]);
  });

  it("a failing v2 chunk is caught by the error boundary instead of blanking the app", async () => {
    stub();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.doMock("../src/V2App", () => { throw new Error("chunk 404"); });
    vi.resetModules();
    const { App: FreshApp } = await import("../src/App");
    window.location.hash = "#/v2/settings";
    render(<FreshApp />);
    expect(await screen.findByRole("alert", undefined, { timeout: 5000 })).toBeTruthy();
    vi.doUnmock("../src/V2App");
  });
});
