import { describe, expect, it, vi } from "vitest";
import { resetClientDiag } from "../src/diag/report";
import { downloadPdf } from "../src/pages/report/pdf";

const deps = (res: Response | (() => Response)) => ({
  fetch: vi.fn(async () => (typeof res === "function" ? res() : res)) as unknown as typeof fetch,
  save: vi.fn(), navigate: vi.fn(),
});

describe("downloadPdf", () => {
  it("saves the PDF under the server's file name pattern", async () => {
    const d = deps(new Response(new Blob(["%PDF"]), { status: 200, headers: { "Content-Type": "application/pdf" } }));
    expect(await downloadPdf("2026-W40", "en", d)).toEqual({ ok: true });
    expect(d.fetch).toHaveBeenCalledWith("/api/reports/2026-W40/pdf?lang=en", { credentials: "same-origin", redirect: "manual" });
    expect(d.save).toHaveBeenCalledWith(expect.any(Blob), "2026-W40-en.pdf");
  });

  it("an expired Access session (opaque redirect / 401) navigates to the same URL instead", async () => {
    const opaque = Object.defineProperty(new Response(null, { status: 200 }), "type", { value: "opaqueredirect" });
    const d = deps(opaque);
    expect(await downloadPdf("2026-W40", "ja", d)).toEqual({ ok: true });
    expect(d.navigate).toHaveBeenCalledWith("/api/reports/2026-W40/pdf?lang=ja");
    const d2 = deps(new Response("", { status: 401 }));
    await downloadPdf("2026-W40", "ja", d2);
    expect(d2.navigate).toHaveBeenCalled();
  });

  it("busy → {ok:false, busy: seconds}; any other failure → busy null; nothing saved", async () => {
    const busy = deps(new Response(JSON.stringify({ error: "pdf busy", retry_after: 20 }), { status: 503, headers: { "Retry-After": "20" } }));
    expect(await downloadPdf("2026-W40", "ja", busy)).toEqual({ ok: false, busy: 20 });
    const fail = deps(new Response(JSON.stringify({ error: "pdf failed" }), { status: 502 }));
    expect(await downloadPdf("2026-W40", "ja", fail)).toEqual({ ok: false, busy: null });
    const offline = { ...deps(new Response()), fetch: vi.fn(async () => { throw new TypeError("offline"); }) as unknown as typeof fetch };
    expect(await downloadPdf("2026-W40", "ja", offline)).toEqual({ ok: false, busy: null });
    expect(busy.save).not.toHaveBeenCalled();
  });

  it("a 5xx hands back its number, from the JSON or the header; busy keeps it too", async () => {
    const body = deps(new Response(JSON.stringify({ error: "pdf failed", diag_id: "E7K2A" }), { status: 502 }));
    expect(await downloadPdf("2026-W40", "ja", body)).toEqual({ ok: false, busy: null, diagId: "E7K2A" });
    const header = deps(new Response("<h1>bad</h1>", { status: 500, headers: { "X-Diag-Id": "H3ADR" } }));
    expect(await downloadPdf("2026-W40", "ja", header)).toEqual({ ok: false, busy: null, diagId: "H3ADR" });
    const busy = deps(new Response(JSON.stringify({ diag_id: "BUSY1" }), { status: 503, headers: { "Retry-After": "20" } }));
    expect(await downloadPdf("2026-W40", "ja", busy)).toEqual({ ok: false, busy: 20, diagId: "BUSY1" });
  });

  it("a failure that is not a server 5xx has no number; a network failure is reported", async () => {
    const notFound = deps(new Response(JSON.stringify({ diag_id: "NOPE1" }), { status: 404, headers: { "X-Diag-Id": "NOPE1" } }));
    expect((await downloadPdf("2026-W40", "ja", notFound) as { diagId?: string }).diagId).toBeUndefined();
    resetClientDiag();
    const report = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", report);
    const offline = { ...deps(new Response()), fetch: vi.fn(async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch };
    expect(await downloadPdf("2026-W40", "ja", offline)).toEqual({ ok: false, busy: null });
    expect(JSON.parse(String((report.mock.calls[0] as unknown as [string, RequestInit])[1].body)).message).toBe("pdf: Failed to fetch");
    vi.unstubAllGlobals();
  });
});
