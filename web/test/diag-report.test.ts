import { render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, UnauthorizedError } from "../src/api/client";
import { ErrorBoundary } from "../src/App";
import { diagIdOf, installClientDiag, reportClientError, resetClientDiag, withDiag } from "../src/diag/report";

const REPORT = "/api/diag/client";
let fetchMock: ReturnType<typeof vi.fn>;
const reports = () => fetchMock.mock.calls.filter(([u]) => u === REPORT);
const sent = (i = 0) => JSON.parse(String((reports()[i][1] as RequestInit).body));
const setOnline = (on: boolean) => vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(on);

beforeEach(() => {
  resetClientDiag();
  fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("withDiag", () => {
  it("appends the number after a middle dot", () => { expect(withDiag("PDF 生成失败", "E7K2")).toBe("PDF 生成失败 · E7K2"); });
  it("returns the text unchanged without one", () => { expect(withDiag("PDF 生成失败")).toBe("PDF 生成失败"); });
});

describe("reportClientError", () => {
  it("sends text, stack, route without its query, and build, by a bare POST", () => {
    window.location.hash = "#/v2/report?week=2026-W40";
    const e = new Error("boom"); e.stack = "at f (a.js:1:1)";
    reportClientError(e, "boundary");
    expect(reports()).toHaveLength(1);
    const init = reports()[0][1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("manual");   // an expired Access session must not be followed to the login origin
    expect(sent()).toEqual({ message: "boundary: boom", stack: "at f (a.js:1:1)", route: "#/v2/report", build: "unknown" });
    window.location.hash = "";
  });

  it("sends the same text once per page load", () => {
    reportClientError(new Error("same"), "w");
    reportClientError(new Error("same"), "w");
    reportClientError(new Error("other"), "w");
    expect(reports()).toHaveLength(2);
  });

  it("sends at most 5 a minute, and more after the minute", () => {
    vi.useFakeTimers({ now: 1_000_000, toFake: ["Date"] });
    for (let i = 0; i < 8; i++) reportClientError(new Error(`e${i}`), "w");
    expect(reports()).toHaveLength(5);
    vi.setSystemTime(1_000_000 + 60_000);
    reportClientError(new Error("e5"), "w");   // refused earlier, so not yet "seen"
    expect(reports()).toHaveLength(6);
  });

  it("sends nothing on the demo site", () => {
    vi.stubEnv("MODE", "demo");
    reportClientError(new Error("x"), "w");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a 401 is not an error", () => {
    reportClientError(new UnauthorizedError(), "w");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("being offline is not an error", () => {
    setOnline(false);
    reportClientError(new TypeError("Failed to fetch"), "w");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a failing report is swallowed and never reported again (rejected, 5xx, or fetch throwing)", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      fetchMock.mockImplementation(async () => { throw new TypeError("network down"); });
      expect(() => reportClientError(new Error("a"), "w")).not.toThrow();
      fetchMock.mockImplementation(async () => new Response("{}", { status: 500 }));
      expect(() => reportClientError(new Error("b"), "w")).not.toThrow();
      fetchMock.mockImplementation(() => { throw new Error("sync"); });
      expect(() => reportClientError(new Error("c"), "w")).not.toThrow();
      await new Promise((r) => setTimeout(r, 0));
      expect(reports()).toHaveLength(3);          // one each: no report of a report
      expect(unhandled).not.toHaveBeenCalled();
    } finally { process.off("unhandledRejection", unhandled); }
  });

  it("does not throw on a thing that cannot be turned into text", () => {
    const hostile = { toString() { throw new Error("no"); } };
    expect(() => reportClientError(hostile, "w")).not.toThrow();
  });

  it("caps what it sends, so a normal report is never over the server's limit", () => {
    const e = new Error("m".repeat(50_000)); e.stack = "s".repeat(50_000);
    reportClientError(e, "w");
    expect(String((reports()[0][1] as RequestInit).body).length).toBeLessThanOrEqual(8 * 1024);
  });
});

describe("noise that is not reported", () => {
  const network = () => new TypeError("Failed to fetch");

  it("an AbortError", () => {
    reportClientError(new DOMException("The operation was aborted.", "AbortError"), "w");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["Failed to fetch", "NetworkError when attempting to fetch resource.", "Load failed"])("network failure %s while the page is hidden", (m) => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    reportClientError(new TypeError(m), "w");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a network failure after pagehide; reported again once the page is back", () => {
    installClientDiag();
    window.dispatchEvent(new Event("pagehide"));
    reportClientError(network(), "w");
    expect(fetchMock).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("pageshow"));
    reportClientError(network(), "w");
    expect(reports()).toHaveLength(1);
  });

  it("a hidden page still reports a real error, and a visible page a network failure", () => {
    reportClientError(network(), "visible");
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    reportClientError(new TypeError("x is not a function"), "w");
    expect(reports()).toHaveLength(2);
  });

  it("the ResizeObserver loop window errors, which carry only a message", () => {
    installClientDiag();
    for (const message of ["ResizeObserver loop completed with undelivered notifications.", "ResizeObserver loop limit exceeded"]) {
      window.dispatchEvent(new ErrorEvent("error", { message }));
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("installClientDiag", () => {
  it("reports window errors and unhandled rejections, once however often it is installed", () => {
    installClientDiag(); installClientDiag();
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("thrown"), message: "thrown" }));
    const ev = new Event("unhandledrejection") as Event & { reason?: unknown };
    ev.reason = new Error("rejected");
    window.dispatchEvent(ev);
    expect(reports().map(([, i]) => JSON.parse(String((i as RequestInit).body)).message)).toEqual(["window: thrown", "promise: rejected"]);
  });
});

describe("ErrorBoundary", () => {
  it("reports what it caught", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const Bad = () => { throw new Error("render broke"); };
    render(createElement(ErrorBoundary, null, createElement(Bad)));
    expect(sent().message).toBe("boundary: render broke");
  });
});

describe("request()", () => {
  const respond = (r: Response) => fetchMock.mockImplementation(async (u: string) => (u === REPORT ? new Response(null, { status: 204 }) : r));
  const failure = (p: Promise<unknown>) => p.then(() => { throw new Error("should fail"); }, (e) => e as ApiError);

  it("a 5xx carries the number from the JSON body", async () => {
    respond(new Response(JSON.stringify({ error: "x", diag_id: "E7K2A" }), { status: 502 }));
    const e = await failure(api.machines());
    expect(e.diagId).toBe("E7K2A");
    expect(diagIdOf(e)).toBe("E7K2A");
    expect(e.body).toEqual({ error: "x", diag_id: "E7K2A" });
    expect(reports()).toHaveLength(0);   // the server already recorded it
  });

  it("a non-JSON 5xx carries the number from the header", async () => {
    respond(new Response("<h1>bad</h1>", { status: 500, headers: { "X-Diag-Id": "H3ADR" } }));
    expect((await failure(api.machines())).diagId).toBe("H3ADR");
  });

  it("a 4xx never carries one, whatever it says", async () => {
    respond(new Response(JSON.stringify({ error: "x", diag_id: "E7K2A" }), { status: 404, headers: { "X-Diag-Id": "E7K2A" } }));
    expect((await failure(api.machines())).diagId).toBeUndefined();
  });

  it("a network failure is reported, rethrown unchanged and has no number", async () => {
    const boom = new TypeError("Failed to fetch");
    fetchMock.mockImplementation(async (u: string) => { if (u === REPORT) return new Response(null, { status: 204 }); throw boom; });
    const e = await failure(api.machines());
    expect(e).toBe(boom);
    expect(diagIdOf(e)).toBeUndefined();
    expect(sent().message).toBe("GET /api/machines: Failed to fetch");
  });

  it("composePreview, which skips request(), does the same", async () => {
    respond(new Response(JSON.stringify({ diag_id: "PR3VW" }), { status: 500 }));
    expect((await failure(api.composePreview("2026-W40", "ja", []))).diagId).toBe("PR3VW");
    const boom = new TypeError("Failed to fetch");
    fetchMock.mockImplementation(async (u: string) => { if (u === REPORT) return new Response(null, { status: 204 }); throw boom; });
    expect(await failure(api.composePreview("2026-W40", "ja", []))).toBe(boom);
    expect(sent().message).toBe("POST /api/reports/2026-W40/pdf/preview: Failed to fetch");
  });
});
