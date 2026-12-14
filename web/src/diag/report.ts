// Browser side of the diagnostics events (design 2026-11-02 §4.3, §6). Reporting must never become a failure of its
// own: nothing here throws, and the send is a bare fetch, so its failure cannot come back through request() or the
// window handlers. This file imports nothing from api/client, which imports it.

const ENDPOINT = "/api/diag/client";
const PER_MINUTE = 5, WINDOW_MS = 60_000;
// The server's own limits, so a normal report is never truncated twice (keepalive bodies are limited too).
const MAX_MESSAGE = 2000, MAX_STACK = 4000, MAX_ROUTE = 200;
const BUILD: string = import.meta.env.VITE_BUILD_ID || "unknown";

const seen = new Set<string>();
let sentAt: number[] = [];
let installed = false;
let pageGone = false;   // between pagehide and pageshow: visibilityState may not have changed yet

/** For tests: this is per-page-load state. */
export function resetClientDiag(): void { seen.clear(); sentAt = []; pageGone = false; }

/** `"PDF 生成失败 · E7K2"`: the same in every language. Without a number the text is returned as is. */
export function withDiag(msg: string, id?: string): string { return id ? `${msg} · ${id}` : msg; }

/** The number of a failure, which only a server 5xx has (ApiError). Anything else, of any shape, has none. */
export function diagIdOf(e: unknown): string | undefined {
  const id = (e as { diagId?: unknown } | null | undefined)?.diagId;
  return typeof id === "string" && id ? id : undefined;
}

/** A 5xx's number: the header is on every 5xx, the JSON field only where the body is an object. */
export function diagIdFrom(res: Response, body: unknown): string | undefined {
  if (res.status < 500) return undefined;
  const inBody = (body as { diag_id?: unknown } | null | undefined)?.diag_id;
  return res.headers.get("X-Diag-Id") ?? (typeof inBody === "string" ? inBody : undefined);
}

// How Chrome, Firefox and Safari word a fetch that did not reach the server.
const NETWORK_FAILURE = /^(Failed to fetch|NetworkError\b|Load failed)/;

/** Noise, not errors: an abort, and a fetch cut off because the user left the page. */
function isNoise(e: unknown): boolean {
  if ((e as { name?: unknown } | null | undefined)?.name === "AbortError") return true;
  const leaving = pageGone || document.visibilityState === "hidden";
  return leaving && e instanceof TypeError && NETWORK_FAILURE.test(e.message);
}

export function reportClientError(e: unknown, where: string): void {
  try {
    if (import.meta.env.MODE === "demo" || isNoise(e)) return;
    // Neither is an error (§4.3). Status by shape: ApiError lives in api/client.
    if ((e as { status?: unknown } | null | undefined)?.status === 401 || navigator.onLine === false) return;
    const message = `${where}: ${e instanceof Error ? e.message : String(e)}`.slice(0, MAX_MESSAGE);
    if (seen.has(message)) return;
    const now = Date.now();
    sentAt = sentAt.filter((t) => now - t < WINDOW_MS);
    if (sentAt.length >= PER_MINUTE) return;   // not marked seen: it may still go out once the minute has passed
    seen.add(message);
    sentAt.push(now);
    const stack = e instanceof Error && e.stack ? e.stack.slice(0, MAX_STACK) : undefined;
    const route = window.location.hash.split("?")[0].slice(0, MAX_ROUTE);
    void fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, stack, route, build: BUILD }),
      credentials: "same-origin",
      redirect: "manual",   // an expired Access session: same reason as request()
      keepalive: true,      // the error may be the last thing this page does
    }).catch(() => {});
  } catch { /* silent by contract */ }
}

export function installClientDiag(): void {
  if (installed) return;
  installed = true;
  window.addEventListener("pagehide", () => { pageGone = true; });
  window.addEventListener("pageshow", () => { pageGone = false; });
  window.addEventListener("error", (ev) => {
    if (!ev.error && String(ev.message).startsWith("ResizeObserver loop")) return;   // the browser's own notice; harmless
    reportClientError(ev.error ?? ev.message, "window");
  });
  window.addEventListener("unhandledrejection", (ev) => reportClientError(ev.reason, "promise"));
}
