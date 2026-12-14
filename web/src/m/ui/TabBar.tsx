import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { t } from "../../i18n/t";
import { d, DUR, EASE } from "../../motion/tokens";
import { useV2 } from "../../ui/context";
import { reducedMotion } from "../motion";
import { DotIcon } from "./dots";
import { mHref, type MPage } from "../route";
import { NAV } from "./nav";

/** The floating bottom bar: one link per page that exists, the current one marked, with a 2px indicator on the bar's
 *  top edge under it that slides from the tab before (MR2, 设计 §4.2). */
export function TabBar({ page, pages }: { page: MPage; pages: MPage[] }) {
  const { lang } = useV2();
  const nav = useRef<HTMLElement>(null), ind = useRef<HTMLSpanElement>(null), prev = useRef(-1);
  const at = pages.indexOf(page);
  useLayoutEffect(() => {
    const bar = nav.current, mark = ind.current;
    if (!bar || !mark) return;
    // the link's box relative to the bar: 20% in, 60% wide
    const box = (i: number) => {
      const a = bar.querySelectorAll<HTMLElement>(".m-tabs-in > a:not([data-ghost])")[i];
      if (!a) return null;
      const r = a.getBoundingClientRect(), br = bar.getBoundingClientRect();
      return { x: r.left - br.left + r.width * 0.2, w: r.width * 0.6 };
    };
    const place = () => {
      const b = box(at);
      if (b) Object.assign(mark.style, { left: `${b.x}px`, width: `${b.w}px` });
      return b;
    };
    const b = place(), from = prev.current;
    prev.current = at;
    const a = from >= 0 && from !== at ? box(from) : null;
    if (b && a && b.w && !reducedMotion() && typeof mark.animate === "function")
      mark.animate([{ transform: `translateX(${a.x - b.x}px) scaleX(${a.w / b.w})` }, { transform: "none" }], { duration: d(DUR.base), easing: EASE.out });
    // a turned phone: the boxes moved, the indicator follows without sliding. The observer also catches the first
    // layout: this effect runs before the shell's own puts html.m (and the tab bar's styles) on <html>, so the first
    // measure can be of unstyled links; observe() reports the box once laid out, and again whenever it changes.
    window.addEventListener("resize", place);
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => { place(); }) : null;
    ro?.observe(bar);
    return () => { window.removeEventListener("resize", place); ro?.disconnect(); };
  }, [at, pages.length]);
  return (
    <nav ref={nav} className="m-tabs" aria-label={t(lang, "nav.pages")}>
      <div className="m-tabs-in" style={{ "--n": pages.length } as CSSProperties}>
        {pages.map((p) => (
          <a key={p} href={mHref(p)} aria-current={p === page ? "page" : undefined}>
            <DotIcon name={p} />{t(lang, NAV[p])}
          </a>
        ))}
      </div>
      <span ref={ind} className="m-tab-ind" aria-hidden="true" />
    </nav>
  );
}
