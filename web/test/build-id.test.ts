// The page's build id (vite.config.ts): what groups browser errors by the bundle that raised them.
import { afterEach, describe, expect, it, vi } from "vitest";
import config from "../vite.config";

const KEY = "import.meta.env.VITE_BUILD_ID";
const defined = async (mode: string) => {
  const c = await (config as unknown as (e: { mode: string; command: string }) => { define?: Record<string, string> })({ mode, command: "build" });
  return c.define?.[KEY];
};
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("build id", () => {
  it("is the first 8 characters of the Workers Builds commit", async () => {
    vi.stubEnv("WORKERS_CI_COMMIT_SHA", "1a2b3c4d5e6f7890");
    expect(await defined("production")).toBe('"1a2b3c4d"');
  });
  it("falls back to the build's time", async () => {
    vi.stubEnv("WORKERS_CI_COMMIT_SHA", "");
    vi.useFakeTimers({ now: Date.UTC(2026, 10, 2, 6, 30), toFake: ["Date"] });
    expect(await defined("production")).toBe('"2026-11-02T06:30"');
  });
  it("is not injected in the demo or under test: they stay unknown", async () => {
    vi.stubEnv("WORKERS_CI_COMMIT_SHA", "1a2b3c4d5e6f7890");
    expect(await defined("demo")).toBeUndefined();
    expect(await defined("test")).toBeUndefined();
    expect(import.meta.env.VITE_BUILD_ID).toBeUndefined();
  });
});
