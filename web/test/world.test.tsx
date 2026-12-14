import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyWorld, getWorld } from "../src/world/store";
import { isModuleHidden, MODULES } from "../src/world/modules";
import { isWorldBusy, isWorldSettling, setWorldFxSource, setWorldPersist, toggleWorld, vtWait } from "../src/world/transitions";
import { setSpeedSource } from "../src/motion/tokens";
import { Led } from "../src/ui/Led";
import { Mod } from "../src/ui/Mod";
import { V2TestProvider } from "./helpers";

// jsdom has no canvas 2D and prints "Not implemented" on every getContext call; answer null quietly.
beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null); });
afterEach(() => vi.unstubAllGlobals());

describe("store", () => {
  it("applies the world to <html> and notifies once per change", () => {
    const seen: string[] = [];
    document.addEventListener("worldchange", (e) => seen.push((e as CustomEvent).detail));
    applyWorld("omote"); applyWorld("omote"); applyWorld("ura");
    expect(document.documentElement.dataset.world).toBe("ura");
    expect(seen).toEqual(["omote", "ura"]);
  });
});

describe("modules", () => {
  it("registers the 此刻, 时间线, 案件, 计划, 週報 and 统计 modules with page-prefixed ids", () => {
    expect(MODULES.map((m) => m.id)).toEqual(["now.run", "now.next", "now.plan", "now.info", "now.cost", "now.uptime", "now.dia", "now.scene", "now.time", "timeline.legend", "timeline.cost", "tasks.cost", "plan.judge", "report.warn", "stats.cost", "stats.review"]);
  });
  it("hides only in 表", () => {
    expect(isModuleHidden("now.cost", ["now.cost"], "omote")).toBe(true);
    expect(isModuleHidden("now.cost", ["now.cost"], "ura")).toBe(false);
    expect(isModuleHidden("now.run", ["now.cost"], "omote")).toBe(false);
  });
  it("<Mod> renders nothing for a hidden module in 表", () => {
    applyWorld("omote");
    render(<V2TestProvider prefs={{ omote: { font: "plex", hide: ["now.cost"] } }}>
      <Mod id="now.cost"><p>cost</p></Mod><Mod id="now.run"><p>run</p></Mod>
    </V2TestProvider>);
    expect(screen.queryByText("cost")).toBeNull();
    expect(screen.getByText("run").closest("[data-mod]")?.getAttribute("data-mod")).toBe("now.run");
  });
});

describe("toggleWorld", () => {
  it("without View Transitions switches directly and persists", async () => {
    const persist = vi.fn();
    setWorldPersist(persist); setWorldFxSource(() => "scan");
    applyWorld("ura");
    await toggleWorld();
    expect(getWorld()).toBe("omote");
    expect(persist).toHaveBeenCalledWith("omote");
    expect(isWorldBusy()).toBe(false);
  });
  it("with reduced motion switches directly even if View Transitions exist", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce") }));
    const start = vi.fn();
    (document as unknown as { startViewTransition: unknown }).startViewTransition = start;
    try {
      for (const fx of ["scan", "ink"] as const) {
        setWorldFxSource(() => fx); applyWorld("ura");
        await toggleWorld();
        expect(getWorld()).toBe("omote");
        expect(document.getElementById("wov")).toBeNull();
      }
      expect(start).not.toHaveBeenCalled();
    } finally { delete (document as unknown as { startViewTransition?: unknown }).startViewTransition; }
  });
  it("a second toggle while busy is ignored, and busy resets after a failure", async () => {
    let finish!: () => void;
    (document as unknown as { startViewTransition: unknown }).startViewTransition = (cb: () => void) => {
      cb();
      return { ready: Promise.reject(new Error("aborted")), finished: new Promise<void>((r) => { finish = r; }) };
    };
    try {
      setWorldFxSource(() => "scan"); applyWorld("ura");
      const first = toggleWorld();
      expect(isWorldBusy()).toBe(true);
      await toggleWorld();                     // ignored
      await first;
      finish?.();
      expect(getWorld()).toBe("omote");
      expect(isWorldBusy()).toBe(false);
    } finally { delete (document as unknown as { startViewTransition?: unknown }).startViewTransition; }
  });
});

describe("busy lock", () => {
  it("resets busy when the transition throws midway", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    (document as unknown as { startViewTransition: unknown }).startViewTransition = () => { throw new Error("boom"); };
    try {
      setWorldFxSource(() => "scan"); applyWorld("ura");
      await toggleWorld();
      expect(isWorldBusy()).toBe(false);
      expect(getWorld()).toBe("ura");          // threw before flipping
      (document as unknown as { startViewTransition?: unknown }).startViewTransition = undefined;
      await toggleWorld();                     // not stuck: a later toggle works
      expect(getWorld()).toBe("omote");
    } finally { delete (document as unknown as { startViewTransition?: unknown }).startViewTransition; }
  });
  it("ignores a second toggle while the first is still running", async () => {
    let finish!: () => void;
    (document as unknown as { startViewTransition: unknown }).startViewTransition = (cb: () => void) => {
      cb();
      return { ready: Promise.resolve(), finished: new Promise<void>((r) => { finish = r; }) };
    };
    (document.documentElement as unknown as { animate: unknown }).animate = () => ({});
    try {
      setWorldFxSource(() => "scan"); applyWorld("ura");
      const first = toggleWorld();
      await Promise.resolve();
      await toggleWorld();                     // ignored: still busy
      expect(getWorld()).toBe("omote");
      expect(isWorldBusy()).toBe(true);
      finish(); await first;
      expect(isWorldBusy()).toBe(false);
    } finally {
      delete (document as unknown as { startViewTransition?: unknown }).startViewTransition;
      delete (document.documentElement as unknown as { animate?: unknown }).animate;
    }
  });
});

// W1 / W3 (design §7, Review Focus 4): a skipped (ready rejects) or throwing transition always restores the classes,
// #wov, the beam colour and busy. jsdom has no View Transitions and no real WAAPI: both are stubbed per test.
type VTStub = { ready: Promise<void>; finished: Promise<void>; updateCallbackDone: Promise<void> };
const DOC = document as unknown as { startViewTransition?: unknown; fonts?: unknown };
const HTML = document.documentElement as unknown as { animate?: unknown };
const H = document.documentElement;
/** A start that runs the update callback on a microtask (as a browser does, after the old snapshot); `ready` waits for
 *  it and resolves or rejects (a skipped transition). `hold`: the callback runs only when the test calls `run()`. */
function stubVT(opts: { skip?: boolean | "early"; hold?: boolean } = {}) {
  const calls: { run: () => void; done: Promise<void> }[] = [];
  DOC.startViewTransition = (cb: () => void | Promise<void>): VTStub => {
    let run!: () => void;
    const go = new Promise<void>((r) => { run = r; });
    const done = go.then(() => cb());
    calls.push({ run, done });
    if (!opts.hold) queueMicrotask(run);
    // "early": skipTransition() before the callback ran — ready rejects at once, the callback still runs later
    const ready = opts.skip === "early" ? Promise.reject(new Error("skipped")) : opts.skip ? done.then(() => Promise.reject(new Error("skipped"))) : done;
    ready.catch(() => {});
    return { ready, finished: done, updateCallbackDone: done };
  };
  HTML.animate = vi.fn(() => ({}));
  return calls;
}
const unstubVT = () => { delete DOC.startViewTransition; delete HTML.animate; delete DOC.fonts; };
/** A 2D context that records the methods called on it and answers every call. */
const recCtx = (calls: string[], over: Record<string, (...a: unknown[]) => unknown> = {}) => new Proxy({}, {
  get: (_o, k) => (...a: unknown[]) => { calls.push(String(k)); return over[String(k)]?.(...a) ?? { data: new Uint8ClampedArray(4), fontBoundingBoxAscent: 0, width: 0 }; },
  set: () => true,
});
const fonts = () => Object.defineProperty(document, "fonts", { configurable: true, value: { load: () => Promise.resolve([]), ready: Promise.resolve() } });
const beamColour = () => document.getElementById("wbeam")?.style.getPropertyValue("--beam") ?? "";

describe("W1 quick scan", () => {
  afterEach(unstubVT);
  it("start throws synchronously → no vt-scan class, no beam colour, busy reset (the world stays: it threw before the switch)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    DOC.startViewTransition = () => { throw new Error("x"); };
    setWorldFxSource(() => "scan"); applyWorld("ura");
    await toggleWorld();
    expect(H.classList.contains("vt-scan")).toBe(false);
    expect(beamColour()).toBe("");
    expect(isWorldBusy()).toBe(false);
    expect(getWorld()).toBe("ura");
  });
  it("a skipped transition (ready rejects) still applies the world and restores", async () => {
    stubVT({ skip: true });
    setWorldFxSource(() => "scan"); applyWorld("ura");
    await toggleWorld();
    expect(getWorld()).toBe("omote");
    expect(H.classList.contains("vt-scan")).toBe(false);
    expect(beamColour()).toBe("");
    expect(isWorldBusy()).toBe(false);
    expect(HTML.animate).not.toHaveBeenCalled();
  });
  it("a skipped transition whose callback runs late: nothing is cleaned up before the switch is in", async () => {
    const calls = stubVT({ skip: "early", hold: true });
    setWorldFxSource(() => "scan"); applyWorld("ura");
    const p = toggleWorld();
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(H.classList.contains("vt-scan")).toBe(true);     // the update callback has not run yet
    expect(isWorldBusy()).toBe(true);
    calls[0].run();
    await p;
    expect(getWorld()).toBe("omote");
    expect(H.classList.contains("vt-scan")).toBe(false);
    expect(isWorldBusy()).toBe(false);
  });
  it("the band takes the colour of the world it brings, set before the snapshots; 820ms inOut, cleared after", async () => {
    let seen = "";
    const calls = stubVT();
    const start = DOC.startViewTransition as (cb: () => void) => VTStub;
    DOC.startViewTransition = (cb: () => void) => { seen = beamColour(); return start(cb); };
    setWorldFxSource(() => "scan"); applyWorld("ura");
    await toggleWorld();
    expect(seen).toBe("#5fd4e0");                          // to 表: teal
    expect(calls).toHaveLength(1);
    const anim = vi.mocked(HTML.animate as (k: unknown, o: KeyframeAnimationOptions) => unknown);
    expect(anim.mock.calls.map(([, o]) => [o.pseudoElement, o.duration, o.easing])).toEqual([
      ["::view-transition-new(root)", 820, "cubic-bezier(.65,0,.35,1)"],
      ["::view-transition-group(wbeam)", 820, "cubic-bezier(.65,0,.35,1)"],
    ]);
    expect(beamColour()).toBe(""); expect(H.classList.contains("vt-scan")).toBe(false);
    await toggleWorld();
    expect(seen).toBe("#ffb547");                          // to 里: amber
    expect(getWorld()).toBe("ura");
  });
  // A chart registers its wait the way EChart does: during the switch's render (here: on worldchange, inside apply).
  // `slow`: the switch's own render takes that long (the clock is advanced inside apply).
  const settleRun = async (chart: (add: (p: Promise<void>) => void) => void, slow = 0) => {
    let clock = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const seen: boolean[] = [];
    const on = () => { seen.push(isWorldSettling()); clock += slow; chart((p) => vtWait.add(p)); };
    document.addEventListener("worldchange", on, { once: true });
    const calls = stubVT({ hold: true });
    setWorldFxSource(() => "scan"); applyWorld("ura");
    const p = toggleWorld();
    for (let i = 0; i < 5; i++) await Promise.resolve();
    let cbDone = false;
    void calls[0].done.then(() => { cbDone = true; });
    calls[0].run();                                       // the update callback runs once, here
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(getWorld()).toBe("omote");                     // the switch itself is synchronous in the callback
    return { p, seen, cbDone: () => cbDone, off: () => document.removeEventListener("worldchange", on) };
  };
  it("ECharts rebuild is awaited ≤300ms inside the VT callback", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const r = await settleRun((add) => add(new Promise<void>(() => {})));   // a chart that never gets its option
      expect(r.seen).toEqual([true]);                      // registered while settling
      await vi.advanceTimersByTimeAsync(299);
      expect(r.cbDone()).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(r.cbDone()).toBe(true);
      expect(vtWait.size).toBe(0); expect(isWorldSettling()).toBe(false);
      await r.p; r.off();
      expect(isWorldBusy()).toBe(false);
    } finally { vi.useRealTimers(); }
  });
  it("300ms is the whole callback's budget: a slow switch render comes out of it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const r = await settleRun((add) => add(new Promise<void>(() => {})), 250);
      await vi.advanceTimersByTimeAsync(49);
      expect(r.cbDone()).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(r.cbDone()).toBe(true);                       // 250 (render) + 50, not 250 + 300
      await r.p; r.off();
    } finally { vi.useRealTimers(); }
  });
  it("a switch render over budget does not wait at all", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const r = await settleRun((add) => add(new Promise<void>(() => {})), 400);
      await vi.advanceTimersByTimeAsync(0);
      expect(r.cbDone()).toBe(true);
      await r.p; r.off();
    } finally { vi.useRealTimers(); }
  });
  it("a chart that has its option sooner lets the callback go at once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let set!: () => void;
      const r = await settleRun((add) => add(new Promise<void>((res) => { set = res; })));
      await vi.advanceTimersByTimeAsync(40);
      expect(r.cbDone()).toBe(false);
      set();
      await vi.advanceTimersByTimeAsync(0);
      expect(r.cbDone()).toBe(true);
      await r.p; r.off();
    } finally { vi.useRealTimers(); }
  });
  it("a wait left from outside the callback window (busy, not settling) does not hold the next switch", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      expect(isWorldSettling()).toBe(false);
      vtWait.add(new Promise<void>(() => {}));             // registered after the last snapshot, never resolved
      const r = await settleRun(() => {});
      await vi.advanceTimersByTimeAsync(0);
      expect(r.cbDone()).toBe(true);                       // no 300ms wait
      await r.p; r.off();
    } finally { vi.useRealTimers(); }
  });
});

describe("W3 ink gather", () => {
  const clean = () => {
    expect(isWorldBusy()).toBe(false);
    expect(document.getElementById("wov")).toBeNull();
    expect(H.classList.contains("inking")).toBe(false);
    expect(H.classList.contains("vt-wink")).toBe(false);
  };
  beforeEach(() => { setSpeedSource(() => 50); });     // 1300ms of dots in ~26ms
  afterEach(() => { unstubVT(); setSpeedSource(() => 1); });

  it("without View Transitions switches directly (no #wov ever added)", async () => {
    fonts();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(recCtx([]) as never);
    const add = vi.spyOn(document.body, "appendChild");
    setWorldFxSource(() => "ink"); applyWorld("ura");
    await toggleWorld();
    expect(getWorld()).toBe("omote");
    expect(add.mock.calls.some(([n]) => (n as Element).id === "wov")).toBe(false);
    clean();
  });
  it("ready rejects → #wov removed, inking / vt-wink gone, busy false, the world applied", async () => {
    stubVT({ skip: true });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(recCtx([]) as never);
    setWorldFxSource(() => "ink"); applyWorld("ura");
    await toggleWorld();
    expect(getWorld()).toBe("omote");
    clean();
  });
  it("a skipped transition whose callback runs late: #wov and the classes stay until the switch is in", async () => {
    const calls = stubVT({ skip: "early", hold: true });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(recCtx([]) as never);
    setWorldFxSource(() => "ink"); applyWorld("ura");
    const p = toggleWorld();
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(document.getElementById("wov")).not.toBeNull();
    expect(H.classList.contains("inking")).toBe(true);
    calls[0].run();
    await p;
    expect(getWorld()).toBe("omote");
    clean();
  });
  it("start throws synchronously → #wov, classes and busy restored", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    DOC.startViewTransition = () => { throw new Error("x"); };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(recCtx([]) as never);
    setWorldFxSource(() => "ink"); applyWorld("ura");
    await toggleWorld();
    expect(getWorld()).toBe("ura");
    clean();
  });
  it("the dot overlay paints no disc (no arc, no full-screen fill)", async () => {
    stubVT(); fonts();
    const calls: string[] = [], fills: number[][] = [];
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(recCtx(calls, { fillRect: (...a) => { fills.push(a as number[]); } }) as never);
    setWorldFxSource(() => "ink"); applyWorld("ura");
    await toggleWorld();
    expect(getWorld()).toBe("omote");
    expect(calls).toContain("clearRect");                 // the dot loop ran
    expect(calls).not.toContain("arc");
    expect(fills.some(([, , w, h]) => w >= window.innerWidth && h >= window.innerHeight)).toBe(false);
    clean();
  });
  it("a throw inside the animation tick removes the overlay, the classes and busy", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubVT(); fonts();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(recCtx([], { clearRect: () => { throw new Error("draw failed"); } }) as never);
    setWorldFxSource(() => "ink"); applyWorld("ura");
    await toggleWorld();
    expect(console.error).toHaveBeenCalled();
    clean();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    await toggleWorld();                       // not stuck
    expect(isWorldBusy()).toBe(false);
  });
  it("a throw while sampling the new world's ink (after the overlay is added) is cleaned up too", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubVT();                                  // no document.fonts: sampleInk throws, after ready
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(recCtx([]) as never);
    setWorldFxSource(() => "ink"); applyWorld("ura");
    await toggleWorld();
    expect(console.error).toHaveBeenCalled();
    expect(HTML.animate).toHaveBeenCalled();   // it got past ready
    clean();
  });
  it("the circle opens from the switch over 640ms inOut on the new root", async () => {
    stubVT(); fonts();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(recCtx([]) as never);
    setWorldFxSource(() => "ink"); applyWorld("ura");
    const btn = document.createElement("button");
    btn.getBoundingClientRect = () => ({ left: 100, top: 40, width: 20, height: 10 }) as DOMRect;
    await toggleWorld(btn);
    const anim = vi.mocked(HTML.animate as (k: { clipPath: string[] }, o: KeyframeAnimationOptions) => unknown);
    expect(anim.mock.calls).toHaveLength(1);
    const [k, o] = anim.mock.calls[0];
    expect([o.pseudoElement, o.duration, o.easing]).toEqual(["::view-transition-new(root)", 640 / 50, "cubic-bezier(.65,0,.35,1)"]);
    expect(k.clipPath[0]).toBe("circle(0px at 110px 45px)");
  });
  it("degrade ≥ 1: every other dot, and the u = 0 stand-in shows exactly the dots that then fly", async () => {
    // 表 → 里: the ink of one board is sampled (every pixel inked), then flies. Frames run only when the test says, at a
    // fixed clock: the first tick frame is drawn at u = 0.1, where every pair paints exactly one 1.4px dot. 里 has no
    // dots in jsdom, so each pair is one-sided and its dot sits where the ink was: the frames can be compared by place.
    const run = async (level: string) => {
      localStorage.setItem("wl-degrade", level);
      applyWorld("omote");
      const r = render(<V2TestProvider><Led text="運行中" /></V2TestProvider>);
      stubVT(); fonts();
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 60, height: 12, right: 60, bottom: 12, x: 0, y: 0, toJSON() { return this; } } as DOMRect);
      let drawn: string[] = [];
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(recCtx([], {
        getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray((w as number) * (h as number) * 4).fill(255) }),
        fillRect: (x, y, w) => { if (w === 1.4) drawn.push(`${(x as number).toFixed(2)},${(y as number).toFixed(2)}`); },
      }) as never);
      const frames: FrameRequestCallback[] = [];
      vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
      vi.spyOn(performance, "now").mockReturnValue(1000);
      const start = DOC.startViewTransition as (cb: () => void) => VTStub;
      let standIn: string[] = [];
      DOC.startViewTransition = (cb: () => void) => { standIn = drawn; drawn = []; return start(cb); };
      setWorldFxSource(() => "ink");
      const p = toggleWorld();
      let tick: string[] | null = null, at = 1000 + 26 * 0.1;
      for (let i = 0; i < 200 && isWorldBusy(); i++) {
        await new Promise((res) => setTimeout(res, 0));
        drawn = [];
        frames.splice(0).forEach((f) => f(at));
        if (!tick && drawn.length) { tick = drawn; at = 1e9; }
      }
      await p;
      r.unmount(); vi.unstubAllGlobals(); unstubVT(); vi.restoreAllMocks();
      return { standIn: [...new Set(standIn)].sort(), tick: [...new Set(tick ?? [])].sort() };
    };
    try {
      const full = await run("0"), half = await run("1");
      expect(getWorld()).toBe("ura");
      expect(full.standIn.length).toBeGreaterThan(20);
      expect(full.tick).toEqual(full.standIn);
      expect(half.standIn.length).toBe(Math.ceil(full.standIn.length / 2));
      expect(half.tick).toEqual(half.standIn);             // the same half, not another one
    } finally { localStorage.removeItem("wl-degrade"); }
  });
});
