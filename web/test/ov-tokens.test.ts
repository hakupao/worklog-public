import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("overlay tokens follow the world, not the OS (C1)", () => {
  it("no stylesheet keys colours on the OS scheme", () => {
    for (const f of ["src/styles.css", "src/styles/v2.css", "src/styles/ov.css", "src/m/styles/m.css"])
      expect(readFileSync(f, "utf8")).not.toMatch(/prefers-color-scheme/);
  });
  it("legacy tokens come from the world", () => {
    const ov = readFileSync("src/styles/ov.css", "utf8");
    for (const sel of ["html.v2[data-world=omote]", "html.v2[data-world=ura]", "html.m[data-m-theme=light]", "html.m[data-m-theme=dark]"])
      expect(ov).toContain(sel);
    expect(ov).toMatch(/--z-toast:\s*60/);
  });
  it("the toast sits above every overlay layer", () => {
    const ov = readFileSync("src/styles/ov.css", "utf8");
    const z = (n: string) => Number(ov.match(new RegExp(`--z-${n}:\\s*(\\d+)`))![1]);
    for (const n of ["scrim", "drawer", "window", "popover", "tip"]) expect(z("toast")).toBeGreaterThan(z(n));
  });
  it("shells use the z variables, the toast host included", () => {
    const v2 = readFileSync("src/styles/v2.css", "utf8"), m = readFileSync("src/m/styles/m.css", "utf8"), leg = readFileSync("src/styles.css", "utf8");
    const ov = readFileSync("src/styles/ov.css", "utf8");
    expect(ov).toMatch(/html\.v2 \.ov-drawer\{[^}]*z-index:var\(--z-drawer\)/);   // the drawer shell moved to ov.css (overlays Task 3)
    expect(ov).toMatch(/\.ov-scrim\{[^}]*z-index:var\(--z-scrim\)/);
    expect(v2).not.toMatch(/\.v2-drawer\.lg2|\.v2-scrim/);
    expect(m).toMatch(/\.m-sheet\{[^}]*z-index:var\(--z-drawer\)/);
    expect(ov).toMatch(/\.toast-host\{[^}]*z-index:var\(--z-toast/);   // the toast host moved to ov.css (overlays Task 5)
    expect(leg).not.toMatch(/\.toast/);
  });
  it("no overlay rule is left in the legacy sheet; the B field look lives in ov.css (Task 10)", () => {
    const leg = readFileSync("src/styles.css", "utf8"), ov = readFileSync("src/styles/ov.css", "utf8");
    for (const sel of [".toast", ".dialog", ".note-form", ".task-select", ".inline-edit"]) expect(leg).not.toContain(sel);
    expect(ov).toMatch(/\.ov-field:is\(:focus,:focus-within\)\{[^}]*inset 3px 0 0 var\(--ov-focus\)/);   // the focus bar
    expect(ov).toContain(".inline-edit__restore");
    expect(readFileSync("src/styles/v2.css", "utf8")).not.toMatch(/\.inline-edit/);
  });
});
