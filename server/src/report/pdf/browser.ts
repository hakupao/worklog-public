// server/src/report/pdf/browser.ts
// Browser Run (design 2026-10-08 §4.2): load the report HTML into a headless Chromium on Cloudflare, let its fonts
// arrive, fit it to one page (__fit, pdf/html.ts) and print. Never navigates to the site (it sits behind Access).
// Workers Free: 1 new browser per 20 s, 10 min a day — a launch refused for that is PdfBusy.
import puppeteer from "@cloudflare/puppeteer";
import type { Op } from "../../diag/op";
import { staticFonts } from "./fonts";

/** hiddenLines: a composed sheet's summary lines not shown whole (html.ts COMPOSED_FIT_JS); they make it over. */
export type Fit = { over: boolean; steps: string[]; fonts: string[]; hiddenLines?: number };

export class PdfBusy extends Error {
  constructor(public retryAfter: number) { super("Browser Run is busy"); }
}

// The wording Task 1 recorded for a refused launch (s3_spike.md); "429" covers both the rate and the daily limit.
const BUSY = /\b429\b|rate limit|time limit/i;

/** Seconds to wait before retrying a refused launch, or null when the failure is something else.
 *  The daily allowance ("Browser time limit exceeded for today") will not come back within the hour. */
export function busyAfter(message: string): number | null {
  if (/time limit/i.test(message)) return 3600;
  return BUSY.test(message) ? 20 : null;
}

const untimed: Op["step"] = (_name, fn) => fn();
// Enough to name what hung; the row's context is dropped whole past its size limit (10 × 150 stays well under it).
const MAX_STILL_LOADING = 10, MAX_URL = 150;

export async function htmlToPdf(binding: Fetcher, html: string, op?: Op): Promise<{ pdf: Uint8Array; fit: Fit }> {
  const step = op?.step ?? untimed;
  const pending = new Set<string>();
  const launched = await step("launch", async () => {
    let browser: Awaited<ReturnType<typeof puppeteer.launch>>;
    try {
      browser = await puppeteer.launch(binding);
    } catch (e) {
      const after = busyAfter(String((e as Error)?.message ?? e));
      if (after !== null) throw new PdfBusy(after);
      throw e;
    }
    return browser;
  });
  try {
    const page = await step("launch", () => launched.newPage());
    page.on("request", (r) => { if (!r.url().startsWith("data:")) pending.add(r.url()); });
    for (const done of ["requestfinished", "requestfailed"] as const) page.on(done, (r) => pending.delete(r.url()));
    const content = await step("fonts", () => staticFonts(html));
    op?.note({ fonts_embedded: !content.includes("fonts.gstatic.com") });
    // "load", then fonts.ready below: on Browser Run networkidle never fired on a page with no network use (15 KB and
    // 600 KB alike, 2026-11-02), and the fonts are embedded so that this page has none.
    await step("load", () => page.setContent(content, { waitUntil: "load", timeout: 30_000 }).catch((e) => {
      throw new Error(`${(e as Error)?.message ?? e}; still loading: ${[...pending].join(" ") || "nothing"}`);
    }));
    // A string, not a function: this file is typed without the DOM lib.
    const fit = await step("fit", async () => {
      const f = (await page.evaluate("document.fonts.ready.then(() => window.__fit())")) as Fit;
      if (!f || typeof f.over !== "boolean") throw new Error("__fit missing");
      return f;
    });
    op?.note({ fit_step: fit.steps });
    if (fit.fonts.length === 0) console.error("[pdf] web fonts missing", fit.fonts);
    if (fit.over) console.error("[pdf] still over one page after", fit.steps, fit.hiddenLines ? `${fit.hiddenLines} summary line(s) not shown whole` : "");
    const pdf = await step("print", () => page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true, pageRanges: "1" }));
    return { pdf, fit };
  } finally {
    op?.note({ still_loading: [...pending].slice(0, MAX_STILL_LOADING).map((u) => u.slice(0, MAX_URL)) });
    await launched.close().catch((e) => console.error("[pdf] close failed", e));
  }
}

/** The renderer the route calls; tests swap it (no browser in vitest). */
export const pdfDeps = { htmlToPdf };
