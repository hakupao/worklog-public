import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { createQueryClient } from "../src/api/queries";
import { DEFAULT_PREFS } from "../src/prefs/defaults";
import type { Lang, Prefs } from "../src/prefs/types";
import { V2Context, type V2Ctx } from "../src/ui/context";

/** Renders v2 components with fixed prefs and no network (the real provider lives in V2App). */
export function V2TestProvider({ children, prefs = {}, lang, setPrefs = () => {} }: {
  children: ReactNode; prefs?: Partial<Prefs>; lang?: Lang; setPrefs?: V2Ctx["setPrefs"];
}) {
  const p = { ...DEFAULT_PREFS, ...prefs };
  const ctx: V2Ctx = { prefs: p, lang: lang ?? p.lang, setPrefs, resetPrefs: () => {}, setLang: () => {} };
  return <QueryClientProvider client={createQueryClient()}><V2Context.Provider value={ctx}>{children}</V2Context.Provider></QueryClientProvider>;
}

/** The custom Listbox (ui/ov/Listbox) in tests: its popup is portalled to <body> and opens on a click. */
export function openList(cb: HTMLElement): HTMLElement {
  if (cb.getAttribute("aria-expanded") !== "true") fireEvent.click(cb);
  return screen.getByRole("listbox");
}
/** Row texts (label only, without the hint) of the open popup. */
export const listLabels = (cb: HTMLElement): string[] =>
  within(openList(cb)).getAllByRole("option").map((o) => o.querySelector(".t")?.textContent ?? o.textContent ?? "");
/** Opens the popup and clicks the row whose label is `label` (the old fireEvent.change on a <select>). */
export function pickOption(cb: HTMLElement, label: string): void {
  const row = within(openList(cb)).getAllByRole("option").find((o) => (o.querySelector(".t")?.textContent ?? o.textContent) === label);
  if (!row) throw new Error(`no option "${label}" in ${listLabels(cb).join(" | ")}`);
  fireEvent.click(row);
}
