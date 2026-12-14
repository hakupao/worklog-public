// web/test/m/no-led.test.ts — D6: the phone has no LED anywhere; dark takes 里's colours and glow, not the dot-matrix.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { act, render, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { PlanSheet } from "../../src/m/pages/PlanSheet";
import { SessionSheet } from "../../src/m/pages/SessionSheet";
import { TaskSheet } from "../../src/m/pages/TaskSheet";
import { dayItem, session } from "../../src/predict/fixtures";
import { V2TestProvider } from "../helpers";

const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = path.join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const wrap = (el: React.ReactElement) => createElement(V2TestProvider, null, el);
afterEach(() => { delete document.documentElement.dataset.mTheme; });

describe("phone: no LED (D6)", () => {
  it("nothing under src/m imports ui/Led or ui/LedLines", () => {
    const bad = walk(path.resolve("src/m")).filter((f) => /\.tsx?$/.test(f) && /from\s*["'][^"']*\/(ui\/)?(Led|LedLines)["']/.test(readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });
  it.each(["light", "dark"] as const)("the three sheets render no LED canvas (%s)", (theme) => {
    document.documentElement.dataset.mTheme = theme;
    const s = session("s1", "2026-10-02 10:00", "2026-10-02 11:00", { summary: "x" });
    for (const el of [
      createElement(SessionSheet, { s, title: "T", onClose: () => {} }),
      createElement(TaskSheet, { id: "T1", onClose: () => {} }),
      createElement(PlanSheet, { item: dayItem({ id: "D1", text: "t" }), act: {} as never, onClose: () => {} }),
    ]) {
      const { container, unmount } = render(wrap(el));
      expect(document.querySelector("canvas[data-tier]")).toBeNull();
      expect(container.querySelector("canvas")).toBeNull();
      unmount();
    }
  });
  it("dark: the sheet carries the 里 hooks; light: the 表 ones", () => {
    for (const [theme, on, off] of [["dark", "ura", "omote"], ["light", "omote", "ura"]] as const) {
      document.documentElement.dataset.mTheme = theme;
      const { unmount } = render(wrap(createElement(SessionSheet, { s: session("s1", "2026-10-02 10:00", "2026-10-02 11:00"), title: "T", onClose: () => {} })));
      const sheet = document.querySelector(".m-sheet")!;
      expect(sheet).toHaveClass("ov-sheet", on);
      expect(sheet).not.toHaveClass(off);
      expect(sheet.querySelector(".ov-hd .ttl")).not.toBeNull();
      expect(sheet.querySelector(".ov-rows .ov-row")).not.toBeNull();
      unmount();
    }
  });
  it("an open sheet follows a theme change (表 → 里 and back)", async () => {
    document.documentElement.dataset.mTheme = "light";
    const { unmount } = render(wrap(createElement(SessionSheet, { s: session("s1", "2026-10-02 10:00", "2026-10-02 11:00"), title: "T", onClose: () => {} })));
    const sheet = () => document.querySelector(".m-sheet")!;
    expect(sheet()).toHaveClass("omote");
    act(() => { document.documentElement.dataset.mTheme = "dark"; });
    await waitFor(() => expect(sheet()).toHaveClass("ura"));
    expect(sheet()).not.toHaveClass("omote");
    act(() => { document.documentElement.dataset.mTheme = "light"; });
    await waitFor(() => expect(sheet()).toHaveClass("omote"));
    unmount();
  });
});
