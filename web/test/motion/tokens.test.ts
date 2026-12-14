import { readFileSync, readdirSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DUR, EASE, LIMIT, cssVars, d, osReduced, rankDelay, reduced, setReducedSource, setSpeedSource } from "../../src/motion/tokens";

const FILES = ["src/styles/v2.css", "src/styles/ov.css", "src/m/styles/m.css", "src/ui/ov/presence.ts", "src/chart/useCanvas.ts",
  ...readdirSync("src/motion").filter((f) => f.endsWith(".ts") && f !== "tokens.ts").map((f) => `src/motion/${f}`),
  // the phone's motion code (motion r2a 设计 §2)
  ...readdirSync("src/m/anim").filter((f) => f.endsWith(".ts")).map((f) => `src/m/anim/${f}`),
  "src/m/theme.ts", "src/m/ui/TabBar.tsx", "src/m/ui/Seg.tsx", "src/m/pages/PlanRow.tsx",
  // round 2b's new timing code (motion r2b 设计 §2)
  "src/led/glow.ts", "src/api/dataChange.ts", "src/ui/changeMark.ts", "src/pages/now/tween.ts", "src/ui/marquee.ts", "src/pages/now/Uptime.tsx"];
const CSS_DUR = /(transition|animation)(-duration|-delay)?\s*:[^;{}]*?(?<![\w-])\d*\.?\d+m?s\b/;   // a bare time in a transition / animation
const BEZIER = /cubic-bezier\(/;
const TS_DUR = /\b(duration|delay)\s*:\s*\d|\bEXIT_\w+\s*=\s*\d|\?\?\s*\d{3,}|setTimeout\([^,]+,\s*\d{2,}/;   // also a default (?? 900) or a timer length

const box = (top: number, left: number) => ({ top, left, width: 20, height: 10, bottom: top + 10, right: left + 20, x: left, y: top, toJSON() { return this; } }) as DOMRect;

afterEach(() => { vi.useRealTimers(); setSpeedSource(() => 1); });

describe("motion literals (§2)", () => {
  it("every duration / curve in the scanned files is a token or marked motion-exempt", () => {
    const bad: string[] = [];
    for (const f of FILES) readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      if (line.includes("motion-exempt:")) return;
      if (/^\s*--[\w-]+\s*:/.test(line)) return;          // a custom-property declaration (the token values themselves)
      const l = line.replace(/var\(--[\w-]+\)/g, "");
      if ((f.endsWith(".css") ? CSS_DUR : TS_DUR).test(l) || BEZIER.test(l)) bad.push(`${f}:${i + 1}: ${line.trim().slice(0, 90)}`);
    });
    expect(bad).toEqual([]);
  });
  it("LIMIT holds the waits that end a motion (r2a 设计 §2): commit 1000ms, optimistic 5000ms, landed 1500ms (r2b 设计 §2)", () => {
    expect(LIMIT.commit).toBe(1000);
    expect(LIMIT.optimistic).toBe(5000);
    expect(LIMIT.landed).toBe(1500);
  });
  it("DUR has round 2b's glow 2000ms and phosphor 300ms (r2b 设计 §2)", () => {
    expect(DUR.glow).toBe(2000);
    expect(DUR.phosphor).toBe(300);
  });
  it("the exempt list stays the one the design names", () => {
    const n = FILES.reduce((k, f) => k + (readFileSync(f, "utf8").match(/motion-exempt:/g) ?? []).length, 0);
    expect(n).toBe(11);   // EXEMPT_COUNT：v2.css 6、ov.css 2、m.css 3（见豁免表）
  });
  it("CSS variables equal tokens.ts, once under html.v2 and once under html.m", () => {
    for (const [f] of [["src/styles/v2.css", "html.v2{"], ["src/m/styles/m.css", "html.m{"]] as const) {
      const css = readFileSync(f, "utf8");
      // scene, glow and phosphor are canvas / WAAPI lengths only (画布 / WAAPI 专用): no CSS variable reads them
      for (const [k, v] of Object.entries(DUR).filter(([k]) => k !== "scene" && k !== "glow" && k !== "phosphor"))
        expect(css.match(new RegExp(`--d-${k}:\\s*${v}ms`, "g"))?.length).toBe(1);
      expect(css.replace(/\s/g, "")).toContain(`--ease-in:${EASE.in}`.replace(/\s/g, ""));
    }
  });
  it("d() divides by the injected speed; rankDelay ranks one frame's batch by position", async () => {
    setSpeedSource(() => 0.5);
    expect(d(DUR.base)).toBe(520);
    setSpeedSource(() => 1);
    vi.useFakeTimers({ toFake: ["requestAnimationFrame"] });
    const els = [box(0, 0), box(40, 0), box(40, 90), box(-500, 0)].map((r) => {
      const el = document.createElement("div"); el.getBoundingClientRect = () => r; return el;
    });
    const got: number[] = [];
    // queued out of order: the rank comes from the position, not the call order
    for (const i of [2, 0, 3, 1]) rankDelay(els[i], (ms) => { got[i] = ms; });
    expect(got).toEqual([]);
    await vi.advanceTimersByTimeAsync(20);
    expect(got).toEqual([0, 24, 48, 180]);   // top 0/40/40 left 0/0/90 → 0/24/48; off screen → max
  });
  it("reduced() follows the injected source", () => { setReducedSource(() => true); expect(reduced()).toBe(true); setReducedSource(osReduced); });
  it("cssVars(speed) scales by the speed it is given", () => { expect(cssVars(0.5)["--d-tap"]).toBe("240ms"); expect(cssVars(1)["--d-base"]).toBe("260ms"); });
});
