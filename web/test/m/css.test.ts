import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const raw = readFileSync("src/m/styles/m.css", "utf8");
const css = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@[^{;]+\{/g, "}");

describe("m.css", () => {
  it("scopes every selector under html.m", () => {
    const bad: string[] = []; const re = /(^|})\s*([^{}@]+)\{/g; let m: RegExpExecArray | null;
    while ((m = re.exec(css))) for (const sel of m[2].split(/,(?![^(]*\))/)) { const s = sel.trim(); if (s && !/^(html\.m\b|from|to|\d+%)/.test(s)) bad.push(s); }
    expect(bad).toEqual([]);
  });
  it("states the seven anti-overflow rules at the top", () => {
    const head = raw.slice(0, raw.indexOf("html.m{"));
    for (const n of ["1 ", "2 ", "3 ", "4 ", "5 ", "6 ", "7 "]) expect(head).toContain(`   ${n}`);
  });
  it("keeps inputs at 16px (no iOS zoom on focus) and the column at 440px", () => {
    expect(raw).toMatch(/html\.m \.m-input\{[^}]*font-size:16px/);
    expect(raw).toMatch(/html\.m \.m-app\{[^}]*max-width:440px/);
  });
  it("defines every colour token for both themes", () => {
    const tokens = (block: string) => [...block.matchAll(/(--[\w-]+):/g)].map((x) => x[1]).sort();
    const light = raw.match(/html\.m\{([^}]*)\}/)![1], dark = raw.match(/html\.m\[data-m-theme=dark\]\{([^}]*)\}/)![1];
    expect(tokens(dark)).toEqual(tokens(light));
  });
  it("animates only the spinner, the cursor and the sheet (spec P8)", () => {
    const names = [...raw.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]).sort();
    expect(names).toEqual(["m-blink", "m-fade", "m-spin", "m-up"]);
    expect(raw).not.toMatch(/scale\(/);
    expect(raw).not.toMatch(/backdrop-filter|--glow|m-backdrop|border-radius:999px/);
    // D6: 里's glow is allowed on the sheet, but only as the world's own tokens (--ov-*-glow resolve to none in 表), never a literal
    for (const m of raw.matchAll(/text-shadow:([^;}]+)/g)) expect(m[1]).toMatch(/^var\(--ov-[\w-]*glow\)$/);
  });
  it("MP2: the new pressed backgrounds are square, and presses fade only over the duration tokens", () => {
    const press = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter((m) => m[1].includes(":active") && m[2].includes("background-color:var(--press)"));
    expect(press).toHaveLength(1);
    expect(press[0][1]).toContain(".m-bk");
    expect(press[0][2]).not.toMatch(/border-radius/);
    const tr = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter((m) => m[1].includes(".m-status") && /transition/.test(m[2]));
    expect(tr.length).toBeGreaterThanOrEqual(2);                       // the fade and the faster :active
    for (const m of tr) expect(m[2]).toMatch(/^transition(-duration)?:(background-color )?var\(--d-(quick|tap)\)( var\(--ease-out\))?$/);
  });
  it("MP2: the static pressed blocks are made transparent after the rules they override (same specificity)", () => {
    const after = (late: string, early: string) => { expect(raw.indexOf(early)).toBeGreaterThan(-1); expect(raw.indexOf(late)).toBeGreaterThan(raw.indexOf(early)); };
    after("html.m .m-sheet .m-seg>button[aria-pressed=true]{background:transparent}", "html.m .m-sheet .m-seg>button[aria-pressed=true]{background:var(--ov-p-bg)");
    after("html.m .m-seg>button[aria-pressed=true]{background:transparent", "html.m .m-seg>button[aria-pressed=true]{background:var(--seg-on)");
  });
});
