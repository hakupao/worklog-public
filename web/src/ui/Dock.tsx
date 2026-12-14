import { useEffect, useRef, useState, type RefObject } from "react";
import type { StrKey } from "../i18n/strings";
import { t } from "../i18n/t";
import { setMobileOptOut } from "../m/route";
import { withoutOverride } from "../prefs/overrides";
import { LANGS, type Lang } from "../prefs/types";
import { isNavigating, navigate } from "../motion/page";
import { replaceHash, v2Href, type V2Page } from "../route";
import { toggleWorld } from "../world/transitions";
import { useV2 } from "./context";
import { Lit } from "./ov/parts";

const NAV: V2Page[] = ["now", "timeline", "tasks", "plan", "report", "stats", "usage"];

/** A ?world= / ?lang= override is a one-off view and never reaches prefs: when the user picks a
 *  value on the dock, the override leaves the hash first, then the setting is written. */
export function dropHashOverride(key: "world" | "lang"): void {
  const cur = window.location.hash, next = withoutOverride(cur, key);
  if (next !== cur) replaceHash(next);
}

/** How close to the bottom edge the pointer must come to raise an auto-hidden dock, and how long it stays up after
 *  the pointer and keyboard focus have left it. */
export const DOCK_EDGE_PX = 40;
export const DOCK_HIDE_MS = 1000;

/** prefs.dock "auto": whether the dock is up. Up while the pointer is in the bottom strip or on the dock, or keyboard
 *  focus is inside it (a mouse click also focuses a link, so only :focus-visible counts); down DOCK_HIDE_MS after all
 *  of these end. Touch screens keep it up in CSS (no hover to reach it with). */
function useDockUp(auto: boolean, nav: RefObject<HTMLElement | null>): boolean {
  const [up, setUp] = useState(!auto);
  useEffect(() => {
    setUp(!auto);
    const el = nav.current;
    if (!auto || !el) return;
    let timer = 0, near = false, focus = false;
    const sync = () => {
      window.clearTimeout(timer);
      if (near || focus) setUp(true);
      else timer = window.setTimeout(() => setUp(false), DOCK_HIDE_MS);
    };
    const move = (e: PointerEvent) => {
      const n = e.clientY >= window.innerHeight - DOCK_EDGE_PX || el.contains(e.target as Node);
      if (n !== near) { near = n; sync(); }
    };
    const out = (e: PointerEvent) => { if (!e.relatedTarget && near) { near = false; sync(); } };   // left the window
    const fin = (e: FocusEvent) => {
      let kb = true;
      try { kb = (e.target as Element).matches(":focus-visible"); } catch { /* no :focus-visible: treat as keyboard */ }
      if (kb !== focus) { focus = kb; sync(); }
    };
    const fout = (e: FocusEvent) => { if (focus && !el.contains(e.relatedTarget as Node | null)) { focus = false; sync(); } };
    window.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerout", out);
    el.addEventListener("focusin", fin);
    el.addEventListener("focusout", fout);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", move);
      document.removeEventListener("pointerout", out);
      el.removeEventListener("focusin", fin);
      el.removeEventListener("focusout", fout);
    };
  }, [auto, nav]);
  return up;
}

export function Dock({ page, onNote }: { page: V2Page; onNote: () => void }) {
  const { lang, setLang, prefs } = useV2();
  const nav = useRef<HTMLElement>(null);
  const auto = prefs.dock === "auto", up = useDockUp(auto, nav);
  // The page reads the mode to take back the room a pinned dock needs (v2.css, html.v2[data-dock=auto]).
  useEffect(() => {
    document.documentElement.dataset.dock = prefs.dock;
    return () => { delete document.documentElement.dataset.dock; };
  }, [prefs.dock]);
  const go = (e: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    // The open page's own key: nothing (its query, a filter, stays) — unless a fade-out is running (rapid clicks),
    // which navigate() then undoes, so the newest click wins.
    if (!isNavigating() && window.location.hash.split("?")[0] === href) return;
    navigate(href);
  };
  const link = (p: V2Page, key: StrKey) => (
    <a key={p} className={`dk${p === page ? " on" : ""}`} href={v2Href(p)} aria-current={p === page ? "page" : undefined}
      onClick={(e) => go(e, v2Href(p))}><Lit text={t(lang, key)} role="btn" tone={p === page ? "primary" : "plain"} /></a>
  );
  return (
    <>
    {/* Two plates at the bottom corners; the nav itself is a click-through strip that rises and sinks as one. */}
    <nav ref={nav} className={`dock${up ? "" : " away"}`} id="dock" aria-label={t(lang, "nav.pages")}>
      <div className="dk-plate">
        <span className="brand"><i /><Lit text={t(lang, "nav.brand")} role="btn" /></span>
        {NAV.map((p) => link(p, `nav.${p}` as StrKey))}
      </div>
      <div className="dk-plate">
        <div className="seg" role="group" aria-label={t(lang, "nav.langGroup")}>
          {LANGS.map((l: Lang) => (
            <button key={l} type="button" className={`dk${l === lang ? " on" : ""}`} aria-pressed={l === lang}
              onClick={(e) => { dropHashOverride("lang"); setLang(l, e.currentTarget); }}><Lit text={t(lang, `lang.${l}` as StrKey)} role="btn" tone={l === lang ? "primary" : "plain"} /></button>
          ))}
        </div>
        <button id="wBtn" type="button" className="dk wbtn" title="W" aria-label={t(lang, "world.toggle")}
          onClick={(e) => { dropHashOverride("world"); void toggleWorld(e.currentTarget); }}><i /><span><Lit text={t(lang, "world.label")} role="btn" /></span></button>
        {link("settings", "nav.settings")}
        <button type="button" className="dk amber" onClick={onNote}><Lit text={t(lang, "nav.note")} role="btn" tone="primary" /></button>
      </div>
    </nav>
    {auto && <><span className="dock-hint l" aria-hidden="true" /><span className="dock-hint r" aria-hidden="true" /></>}
    {/* outside the dock: the dock is transformed (a containing block for fixed children) and clipped on a phone */}
    <a className="dk mob" href="#/m/now" onClick={() => setMobileOptOut(false)}>{t(lang, "m.mobile")}</a>
    </>
  );
}
