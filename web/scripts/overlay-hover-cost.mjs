// Hover cost of the timeline tip, the method of docs/projects/2026-10-27-overlays/evidence/checkpoints/step_12.md:
// demo build, headless real Chrome, 1512x945, a fresh page per world, a warm-up pass then 123 synthetic moves across the
// timeline band. Per move: CDP Performance.getMetrics deltas (whole page) and dispatch -> second rAF.
//   node scripts/overlay-hover-cost.mjs [--base http://localhost:4174/worklog-public/] [--dpr 2]
import { chromium } from "playwright-core";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const B = arg("base", "http://localhost:4174/worklog-public/");
const DPR = Number(arg("dpr", "2"));
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const MOVES = 123;
// the tip-timeline sweep points of overlay-shots.mjs
const PROBES = [[420, 214], [400, 200], [500, 214], [600, 240], [700, 180], [300, 214], [520, 260]];

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const out = {};

for (const world of ["ura", "omote"]) {
  const ctx = await browser.newContext({ viewport: { width: 1512, height: 945 }, deviceScaleFactor: DPR });
  await ctx.route("**/favicon.ico", (r) => r.fulfill({ status: 204 }));
  const page = await ctx.newPage();
  await page.goto(`${B}?r=${world}&world=${world}#/v2/timeline`);
  await page.waitForTimeout(1800);
  let y = null;
  for (const [px, py] of PROBES) {
    await page.mouse.move(px - 30, py); await page.mouse.move(px, py, { steps: 6 }); await page.waitForTimeout(300);
    if (await page.locator(".ov-tip-host.on").first().isVisible().catch(() => false)) { y = py; break; }
  }
  if (y === null) { out[world] = "no .ov-tip-host.on on any probe"; await ctx.close(); continue; }
  await page.evaluate(() => {
    window.__hv = [];
    addEventListener("pointermove", () => {
      const t = performance.now();
      requestAnimationFrame(() => requestAnimationFrame(() => window.__hv.push(performance.now() - t)));
    }, { capture: true });
  });
  const xs = Array.from({ length: MOVES }, (_, i) => 300 + i * 4);
  const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const pass = async () => { for (const x of xs) { await page.mouse.move(x, y); await frames(); } };
  await pass(); // warm-up
  const cold = await page.evaluate(() => window.__hv[0]);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Performance.enable");
  const m = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((e) => [e.name, e.value]));
  await page.evaluate(() => { window.__hv = []; });
  const a = await m();
  await pass();
  const b = await m();
  const hv = await page.evaluate(() => window.__hv);
  const per = (k) => +(((b[k] - a[k]) * 1000) / MOVES).toFixed(2);
  out[world] = { y, task: per("TaskDuration"), script: per("ScriptDuration"), layout: per("LayoutDuration"),
    rafMedian: +median(hv).toFixed(1), coldFirst: +cold.toFixed(1), moves: hv.length };
  await ctx.close();
}

await browser.close();
console.log(JSON.stringify({ dpr: DPR, ...out }, null, 1));
