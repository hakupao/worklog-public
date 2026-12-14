// Where the server's number shows (design 2026-11-02 §6): only a 5xx has one, the rest of the message is untouched.
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, ConflictError } from "../src/api/client";
import { toast } from "../src/components/Toast";
import { ErrorState } from "../src/m/ui/State";
import { t } from "../src/i18n/t";
import { reportWriteError } from "../src/pages/writeError";
import { V2TestProvider } from "./helpers";

afterEach(() => vi.restoreAllMocks());

describe("reportWriteError (desktop and phone writes)", () => {
  it("a 5xx's toast carries the number", () => {
    const err = vi.spyOn(toast, "error").mockImplementation(() => {});
    reportWriteError("zh", new ApiError(502, {}, "E7K2A"));
    expect(err).toHaveBeenCalledWith(`${t("zh", "tl.p.saveFailed")} · E7K2A`);
  });
  it("a conflict's or a network failure's does not", () => {
    const err = vi.spyOn(toast, "error").mockImplementation(() => {});
    reportWriteError("zh", new ConflictError({}));
    reportWriteError("zh", new TypeError("Failed to fetch"));
    expect(err).toHaveBeenNthCalledWith(1, t("zh", "tl.p.conflict"));
    expect(err).toHaveBeenNthCalledWith(2, t("zh", "tl.p.saveFailed"));
  });
});

describe("phone ErrorState", () => {
  const show = (error: unknown, lang: "zh" | "ja" | "en" = "zh") => render(<V2TestProvider lang={lang}><ErrorState error={error} onRetry={() => {}} /></V2TestProvider>);
  it.each(["zh", "ja", "en"] as const)("%s: same format with a number", (lang) => {
    show(new ApiError(500, {}, "E7K2A"), lang);
    expect(screen.getByRole("alert").querySelector("p")!.textContent).toBe(`${t(lang, "m.err.load")} · E7K2A`);
  });
  it("none without one", () => {
    show(new TypeError("Failed to fetch"));
    expect(screen.getByRole("alert").querySelector("p")!.textContent).toBe(t("zh", "m.err.load"));
  });
});
