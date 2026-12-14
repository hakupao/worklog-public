import { useCallback, useEffect, useState } from "react";
import { d, DUR } from "../motion/tokens";
import { reducedMotion } from "./motion";

export type ThemeChoice = "system" | "dark" | "light";
/** Per device (plan Global Constraints): a phone and a desktop often want different themes. */
export const THEME_KEY = "wl-m-theme";
const DARK_Q = "(prefers-color-scheme: dark)";

export function readThemeChoice(): ThemeChoice {
  try { const v = localStorage.getItem(THEME_KEY); return v === "dark" || v === "light" ? v : "system"; } catch { return "system"; }
}
export const resolveTheme = (c: ThemeChoice, sysDark: boolean): "dark" | "light" => (c === "system" ? (sysDark ? "dark" : "light") : c);
export const nextChoice = (c: ThemeChoice): ThemeChoice => (c === "system" ? "dark" : c === "dark" ? "light" : "system");
const systemDark = () => typeof window.matchMedia !== "function" || window.matchMedia(DARK_Q).matches;

export function useMobileTheme() {
  const [choice, setState] = useState<ThemeChoice>(readThemeChoice);
  const [sysDark, setSysDark] = useState(systemDark);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(DARK_Q), on = () => setSysDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const setChoice = useCallback((c: ThemeChoice) => {
    setState(c);
    try { if (c === "system") localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, c); } catch { /* blocked: this page only */ }
  }, []);
  return { choice, resolved: resolveTheme(choice, sysDark), setChoice };
}

/** Cold start: App lays the stored theme's background under the page while the lazy phone chunk (and its stylesheet, and
 *  the data-m-theme it sets in a layout effect) is still loading — otherwise a dark phone flashes the light body first.
 *  MobileApp clears it the moment html.m's own background applies. */
export const MOBILE_BG = { light: "#f2f2f7", dark: "#000000" } as const;
export function paintMobileBg(): void {
  document.documentElement.style.backgroundColor = MOBILE_BG[resolveTheme(readThemeChoice(), systemDark())];
}
export function clearMobileBg(): void { document.documentElement.style.removeProperty("background-color"); }

/** The theme the shell has applied (<html data-m-theme>), as an external store: a sheet open while the theme changes
 *  (the system switching to dark, the 主题 key) follows it instead of keeping the look it opened with. */
export function subscribeMTheme(on: () => void): () => void {
  if (typeof MutationObserver !== "function") return () => {};
  const mo = new MutationObserver(on);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-m-theme"] });
  return () => mo.disconnect();
}
export const isMDark = () => document.documentElement.dataset.mTheme === "dark";

/** MT1 (设计 §4.3): on a theme change (not the first paint) <html> carries .m-theming for DUR.base, and m.css
 *  transitions colours only while it is there. Never under reduced motion: that, not the CSS order, is what keeps the
 *  transition off then. Another change restarts the wait. */
let theming = 0;
export function themeChanged(): void {
  if (reducedMotion()) return;
  document.documentElement.classList.add("m-theming");
  clearTimeout(theming);
  theming = window.setTimeout(() => document.documentElement.classList.remove("m-theming"), d(DUR.base));
}
export function __resetThemeAnimForTests(): void {
  clearTimeout(theming);
  theming = 0;
  document.documentElement.classList.remove("m-theming");
}
