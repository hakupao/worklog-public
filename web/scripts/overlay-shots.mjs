// Overlay screenshots for the overlays project (docs/projects/2026-10-27-overlays): one PNG per surface x cell, taken
// against the demo build (`npm run build:demo && npm run preview:demo`, base /worklog-public/). Images are gitignored.
//   node scripts/overlay-shots.mjs --out <dir> [--only id,id] [--base http://localhost:4174/worklog-public/]
// Desktop: <dir>/<id>__<omote|ura>__os-<light|dark>.png   Mobile: <dir>/<m-id>__<light|dark>__os-<light|dark>.png
// A surface whose trigger fails is logged and gets no PNG (listed at the end); nothing is faked.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const OUT = path.resolve(arg("out", "../docs/projects/2026-10-27-overlays/evidence/before"));
const ONLY = arg("only", "")?.split(",").filter(Boolean);
const B = arg("base", "http://localhost:4174/worklog-public/");
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const missing = [], taken = [];
let n = 0;

// fresh document per shot: a hash-only change does not reload, and the demo DB resets on each load
async function open(page, hash, { world, theme } = {}) {
  await page.goto("about:blank");
  if (theme) await page.addInitScript((t) => { try { localStorage.setItem("wl-m-theme", t); } catch {} }, theme);
  await page.goto(`${B}?r=${++n}${world ? `&world=${world}` : ""}${hash}`);
  await page.waitForTimeout(1800);
}
const click = (page, loc) => loc.click({ force: true, timeout: 4000 });
const text = (page, t, o) => page.getByText(t, o).first();

// desktop surfaces: route + trigger. A trigger throws when it cannot reach the surface.
const toastUp = (page, kind) => page.evaluate((k) => {
  const t = window.__wlToast;
  if (!t) throw new Error("no window.__wlToast (is this the demo build?)");
  if (k === "info") t.info("Task updated", { label: "撤销", onClick() {} }, 60000);
  else t.error("Could not save: the task was changed elsewhere", undefined, 60000);
}, kind).then(() => page.waitForTimeout(500));
// the surface must really be up before we shoot: wait for its root, else the shot is logged as missing
const up = (sel) => (p) => p.waitForSelector(sel, { state: "visible", timeout: 3000 });
const drawerUp = up("aside.ov-drawer[data-ov=open][role=dialog]");
const withDrawer = (f) => async (p) => { await f(p); await drawerUp(p); };
const taskDrawer = (page) => click(page, page.locator(".trow").first());
// hover candidate points until a shown tip (.ov-tip-host.on) appears
const sweep = async (p, pts) => {
  for (const [x, y] of pts) {
    await p.mouse.move(x - 30, y); await p.mouse.move(x, y, { steps: 6 }); await p.waitForTimeout(300);
    if (await p.locator(".ov-tip-host.on").first().isVisible().catch(() => false)) return;
  }
  throw new Error("no .ov-tip-host.on appeared on any hover point");
};
const D = {
  session: ["timeline", withDrawer((p) => click(p, text(p, "09:41–10:52")))],
  note: ["timeline", withDrawer((p) => click(p, p.locator('[class*="note"]:not(.v2-note)').first()))],
  task: ["tasks", withDrawer(taskDrawer)],
  // 今日安排 rows (.drow) open the day drawer, timetable rows (.ttrow) the plan item drawer (PlanPage)
  day: ["plan", withDrawer((p) => click(p, p.locator(".drow[data-id]").first()))],
  item: ["plan", withDrawer((p) => click(p, p.locator(".ttrow[data-id]").first()))],
  cell: ["report", withDrawer((p) => click(p, p.locator("td, [data-cell]").nth(8)))],
  newtask: ["tasks", (p) => click(p, text(p, "+ New task"))],
  notepanel: ["timeline", async (p) => { await click(p, text(p, "+ Add note")); await up(".v2-note")(p); }],
  // the shared Confirm over the day drawer (删除这条 is never disabled; a 案件's 删除 is while anything is linked)
  confirm: ["plan", async (p) => {
    await click(p, p.locator(".drow[data-id]").first()); await drawerUp(p); await p.waitForTimeout(400);
    await click(p, p.locator("aside.ov-drawer .ov-btn.danger").first()); await up(".ov-cf[role=alertdialog]")(p);
  }],
  rangexlsx: ["report", async (p) => { await click(p, text(p, /xlsx/i)); await up(".rx")(p); }],
  // the demo cannot generate a composition, so none is ever stale: the shot answers the composer check with stale text
  // (in-page, the demo's own fetch shim wrapped) to reach the ask the 週報's ↓ PDF shows then
  cmpask: ["report", async (p) => {
    await p.evaluate(() => {
      const f = window.fetch;
      window.fetch = async (i, init) => {
        const r = await f(i, init), u = String(i instanceof Request ? i.url : i);
        if (!u.includes("/pdf/compose") || (init?.method ?? "GET") !== "GET" || !r.ok) return r;
        const j = await r.clone().json();
        return new Response(JSON.stringify({ ...j, text: { summary: ["■ demo"], days: {} }, stale: { selection: true, inputs: false } }), { headers: { "content-type": "application/json" } });
      };
    });
    await click(p, p.getByRole("button", { name: /pdf/i }).first()); await up(".cmp-ask")(p);
  }],
  // the custom Listbox's popup (T7), portalled to <body>: the 案件 picker inside the 补记 panel (must sit above it,
  // unclipped), the plan's 从计划添加, and a predict rule's 模式
  taskselect: ["timeline", async (p) => {
    await click(p, text(p, "+ Add note")); await up(".v2-note")(p);
    await click(p, p.locator(".v2-note .task-select [role=combobox]")); await up("[role=listbox]")(p);
  }],
  "listbox-plan": ["plan", async (p) => { await click(p, p.locator(".pl-pick [role=combobox]").first()); await up("[role=listbox]")(p); }],
  "listbox-predict": ["settings", async (p) => {
    const cb = p.locator(".prule [role=combobox]").first();
    await cb.scrollIntoViewIfNeeded(); await click(p, cb); await up("[role=listbox]")(p);
  }],
  // the new-task window's 受領日 with its DatePanel open (the ▦ button; the panel never takes focus)
  datefield: ["tasks", async (p) => {
    await click(p, text(p, "+ New task")); await up(".ov-win .ov-df")(p);
    await click(p, p.locator(".ov-win .ov-df .cal").first()); await up(".ov-dp [role=grid]")(p);
  }],
  "toast-info": ["tasks", (p) => toastUp(p, "info")],
  "toast-error": ["tasks", (p) => toastUp(p, "error")],
  "tip-timeline": ["timeline", (p) => sweep(p, [[420, 214], [400, 200], [500, 214], [600, 240], [700, 180], [300, 214], [520, 260]])],
  // 统计 ECharts views (.sv-ec; sections mount on scroll): sweep a grid across each until ECharts' own tooltip box (.ov-tip,
  // the page's TipHost is .ov-tip-host) is shown — it hides with display:none / opacity 0 otherwise
  "tip-stats": ["stats", async (p) => {
    for (let y = 0; y < 9600; y += 600) { await p.evaluate((y) => window.scrollTo(0, y), y); await p.waitForTimeout(250); }
    const shown = () => p.evaluate(() => [...document.querySelectorAll(".ov-tip:not(.ov-tip-host)")].some((e) => { const s = getComputedStyle(e); return s.display !== "none" && s.visibility !== "hidden" && +s.opacity > 0.05 && e.textContent; }));
    const boxes = p.locator(".sv-ec"), n = await boxes.count();
    for (let i = 0; i < n; i++) {
      await boxes.nth(i).scrollIntoViewIfNeeded({ timeout: 3000 }); const b = await boxes.nth(i).boundingBox();
      if (!b) continue;
      for (const fy of [0.85, 0.7, 0.5]) for (let fx = 0.1; fx < 1; fx += 0.1) {
        await p.mouse.move(b.x + b.width * fx, b.y + b.height * fy, { steps: 4 }); await p.waitForTimeout(260);
        if (await shown()) { await p.waitForTimeout(400); return; } // let the 0.2s fade finish
      }
    }
    throw new Error("no ECharts tooltip appeared on any .sv-ec");
  }],
};
// mobile surfaces (html.m, 390x844): tap a row, or raise a toast
const tap = (sel) => async (p) => { await click(p, p.locator(sel).first()); await p.waitForSelector(".m-sheet", { timeout: 3000 }); };
const M = {
  "m-session": ["tl", tap(".m-row, [class*=srow], [class*=row]")],
  // the 案件 sheet loads its detail after opening: shoot only once its ruled rows are there (a list-only shot is a miss)
  "m-task": ["tasks", async (p) => { await tap(".m-row-wrap")(p); await p.waitForSelector(".m-sheet .ov-rows", { timeout: 5000 }); }],
  "m-plan": ["plan", tap("[class*=row] button, .m-row, [class*=row]")],
  "m-toast": ["now", (p) => toastUp(p, "info")],
};

const want = (id) => !ONLY.length || ONLY.includes(id);
async function run(id, file, ctxOpts, scheme, hash, opts, trigger) {
  const ctx = await browser.newContext({ ...ctxOpts, deviceScaleFactor: 1 });
  await ctx.route("**/favicon.ico", (r) => r.fulfill({ status: 204 }));
  const page = await ctx.newPage();
  try {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page, hash, opts);
    await trigger(page);
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(OUT, `${file}.png`) });
    taken.push(file);
  } catch (e) {
    missing.push(`${file}: ${String(e.message).split("\n")[0]}`);
  } finally { await ctx.close(); }
}

for (const [id, [route, trig]] of Object.entries(D)) if (want(id))
  for (const world of ["omote", "ura"]) for (const scheme of ["light", "dark"])
    await run(id, `${id}__${world}__os-${scheme}`, { viewport: { width: 1512, height: 945 } }, scheme, `#/v2/${route}`, { world }, trig);
for (const [id, [route, trig]] of Object.entries(M)) if (want(id))
  for (const theme of ["light", "dark"]) for (const scheme of ["light", "dark"])
    await run(id, `${id}__${theme}__os-${scheme}`, { viewport: { width: 390, height: 844 } }, scheme, `#/m/${route}`, { theme }, trig);

await browser.close();
console.log(`${taken.length} shots in ${OUT}`);
if (missing.length) console.log(`MISSING (${missing.length}):\n  ${missing.join("\n  ")}`);
