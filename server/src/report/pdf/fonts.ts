// server/src/report/pdf/fonts.ts
// Google Fonts answers a current browser with variable fonts, which Chromium prints as Type 3 (soft in some PDF
// viewers); an old browser gets static instances, printed as CID TrueType (verified 2026-10-08). So the Worker asks
// once, with an old UA and only this page's characters, and inlines that CSS. The font files are embedded as data: URLs
// too (8-10 files, about 100-480 KB): they are the page's only network use, and one stuck file once held setContent until its
// timeout (2026-11-02). A file that fails twice keeps its URL for the page to try. "…" is always asked for: the line clamp draws it, it is not in the text. Any failure keeps the <link> (variable fonts, still a valid PDF). Network waits and native base64 only
// (Workers Free: 10 ms CPU).
const OLD_UA = "Mozilla/5.0 (Windows NT 6.1) AppleWebKit/534.30 (KHTML, like Gecko) Chrome/12.0.742.100 Safari/534.30";
const LINK = /<link href="(https:\/\/fonts\.googleapis\.com\/css2\?[^"]+)" rel="stylesheet">/;
const unesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

const FONT_URL = /url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)\s*format\('([a-z0-9]+)'\)/g;
const FILE_MS = 5_000;   // one attempt at one small file; a guard, normally ~100 ms
// Past ~1000 distinct characters Google answers with whole fonts (8 MB a file, measured 2026-11-02): those stay URLs.
const MAX_FILE = 1024 * 1024, MAX_TOTAL = 2 * 1024 * 1024;

async function fontFile(url: string, fetchFn: typeof fetch): Promise<Uint8Array | null> {
  let why = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetchFn(url, { signal: AbortSignal.timeout(FILE_MS) });
      if (r.ok && Number(r.headers.get("Content-Length") ?? 0) > MAX_FILE) {
        console.error(`[pdf] font file too large to embed: ${url}`);
        return null;
      }
      if (r.ok) return new Uint8Array(await r.arrayBuffer());
      why = String(r.status);
    } catch (e) {
      why = String((e as Error)?.message ?? e);
    }
  }
  console.error(`[pdf] font file not embedded: ${why} ${url}`);
  return null;
}

async function embedFiles(css: string, fetchFn: typeof fetch): Promise<string> {
  const urls = [...new Set([...css.matchAll(FONT_URL)].map((m) => m[1]))];
  const files = new Map(await Promise.all(urls.map(async (u) => [u, await fontFile(u, fetchFn)] as const)));
  let total = 0;
  return css.replace(FONT_URL, (all, url: string, format: string) => {
    const bytes = files.get(url);
    if (!bytes || bytes.length > MAX_FILE || (total += bytes.length) > MAX_TOTAL) return all;
    return `url(data:font/${format};base64,${Buffer.from(bytes).toString("base64")}) format('${format}')`;
  });
}

export async function staticFonts(html: string, fetchFn: typeof fetch = fetch): Promise<string> {
  const m = LINK.exec(html);
  if (!m) return html;
  try {
    const body = html.slice(Math.max(0, html.indexOf("<body")))
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "").replace(/<[^>]*>/g, "");
    const chars = [...new Set(Array.from(`${unesc(body)}…`.replace(/[\r\n\t]+/g, "")))].join("");   // U+0020 / U+2009 are drawn: keep (R13)
    const url = `${unesc(m[1])}&text=${encodeURIComponent(chars)}`;
    const r = await fetchFn(url, { headers: { "User-Agent": OLD_UA }, signal: AbortSignal.timeout(FILE_MS) });
    if (!r.ok) { console.error("[pdf] static fonts", r.status); return html; }
    const css = await embedFiles(await r.text(), fetchFn);
    return html.replace(m[0], () => `<style>${css}</style>`);
  } catch (e) {
    console.error("[pdf] static fonts", e);
    return html;
  }
}
