import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { __resetWriteQueuesForTests } from "../src/api/queries";
import { __resetToastsForTests } from "../src/components/Toast";
import { __resetLedForTests } from "../src/led/testing";
import { __resetPrefsQueueForTests } from "../src/prefs/usePrefs";
import { __resetNoteForTests } from "../src/ui/note";
import { __resetTaskBadgesForTests } from "../src/ui/taskBadges";

// jsdom has no Path2D; the canvas-rec fake records fill(path, rule) and reads the path's `d` (B3b drawGlyph tests).
if (typeof (globalThis as { Path2D?: unknown }).Path2D === "undefined") {
  (globalThis as { Path2D?: unknown }).Path2D = class { constructor(public d?: string) {} };
}

// findBy* / waitFor give up after 1s by default. A page that lazy-loads a chunk (the 统计 views) takes 0.6–0.75s to
// its first draw on an idle machine and well past 1s under load (other suites running), so the default turned a slow
// first paint into an assertion failure (sub7b F6). Waits still end as soon as their condition holds.
configure({ asyncUtilTimeout: 10_000 });

// jsdom has no canvas 2D and prints "Not implemented" on every getContext call; answer null quietly
// (sub-project 1 carry). A test that needs a fake context spies again; restoreAllMocks undoes both.
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  // degrade() falls back to the core count when no wl-degrade is set, and jsdom reports os.cpus().length: 1 on the
  // CI runner (≤ 4 cores), 0 on a Mac. Pin 8 cores so every test runs at level 0 everywhere (motion r2b 设计 §10.1).
  // Not a wl-degrade key: the tests' localStorage.clear() would drop it. A test of another level sets wl-degrade or
  // spies again (test/motion/perf.test.ts cores()); restoreAllMocks below undoes this after each test.
  vi.spyOn(navigator, "hardwareConcurrency", "get").mockReturnValue(8);
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  // The per-item write queues (queries.ts) are module-level, shared across every QueryClient —
  // deliberately, but that also means they're shared across tests in the same file. A chain a
  // test leaves pending (an unresolved fetch mock, an assertion that throws before awaiting a
  // write) would otherwise silently couple it to the next test that writes the same
  // session/task/note id.
  __resetWriteQueuesForTests();
  __resetPrefsQueueForTests();
  __resetLedForTests();
  __resetNoteForTests();
  __resetToastsForTests();
  __resetTaskBadgesForTests();
  // The canRaster memo is module-global: a test that fakes getContext must not leak into the next file. Imported lazily:
  // a static import here would load badge/objects before badge-cull.test's vi.mock of ./culled is in place.
  (await import("../src/badge/cache")).__resetBadgeCacheForTests();
  // Phone motion state (设计 §3) and desktop language fades (设计 §7.1), lazily for the same reason. A test file's
  // vi.mock stand-in of one of these has no reset (and no real state to reset), and vitest's factory mock throws on
  // reading an export it does not define, so `?.()` is too late: ask with `in` first (test/m/setup-mocks.test.ts).
  const pg = await import("../src/m/anim/page");
  if ("__resetPageAnimForTests" in pg) pg.__resetPageAnimForTests();
  const th = await import("../src/m/theme");
  if ("__resetThemeAnimForTests" in th) th.__resetThemeAnimForTests();
  const ml = await import("../src/m/anim/lang");
  if ("__resetMLangForTests" in ml) ml.__resetMLangForTests();
  const dy = await import("../src/m/anim/day");
  if ("__resetDayAnimForTests" in dy) dy.__resetDayAnimForTests();
  const sg = await import("../src/m/ui/Seg");
  if ("__resetSegForTests" in sg) sg.__resetSegForTests();
  const lf = await import("../src/motion/langFade");
  if ("__resetLangFadeForTests" in lf) lf.__resetLangFadeForTests();
  // round 2b's module state (motion r2b 计划 Global Constraints「测试复位」)
  const gl = await import("../src/led/glow");
  if ("__resetGlowForTests" in gl) gl.__resetGlowForTests();
  const dc = await import("../src/api/dataChange");
  if ("__resetDataChangeForTests" in dc) dc.__resetDataChangeForTests();
  const tw = await import("../src/pages/now/tween");
  if ("__resetTweenForTests" in tw) tw.__resetTweenForTests();
  const mq = await import("../src/ui/marquee");
  if ("__resetMarqueeForTests" in mq) mq.__resetMarqueeForTests();
});
