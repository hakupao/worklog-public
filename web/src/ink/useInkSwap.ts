import { useLayoutEffect, useRef, type RefObject } from "react";
import { offScreen, rippleMs } from "../motion/ripple";
import { reduced } from "../motion/tokens";
import { swap } from "./fx";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** 表 plain text that changes with the language ripple (§6 first wave: 表's <Lit>, which used to change in one frame
 *  beside boards that slide): a language change waits for its ripple delay and slides. Any other change (a new title,
 *  a hover line) stays what it was: instant. The first text (even "") is written as is; `still`: never an fx. */
export function useInkSwap(ref: RefObject<HTMLElement | null>, text: string, lang: string, still = false): void {
  const timer = useRef(0), prevLang = useRef(lang), first = useRef(true);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const langChanged = prevLang.current !== lang;
    prevLang.current = lang;
    clearTimeout(timer.current);
    const isFirst = first.current;
    first.current = false;
    if (isFirst || still || !langChanged || reduced() || offScreen(el)) { swap(el, esc(text), "lang", "none"); return; }
    timer.current = window.setTimeout(() => swap(el, esc(text), "lang", "slide"), rippleMs(el, 1));
  }, [text, lang, still]); // eslint-disable-line react-hooks/exhaustive-deps -- the ref is the same element for the hook's life
  useLayoutEffect(() => () => clearTimeout(timer.current), []);
}
