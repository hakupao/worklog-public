import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ComponentType } from "react";
import { useTasks } from "../api/queries";
import { inIntentScope, notPrefs } from "../api/settleScope";
import { useApiLang } from "../api/useApiLang";
import { ToastHost } from "../components/Toast";
import { subscribeHash } from "../lib/hash";
import { htmlLang } from "../i18n/t";
import { setFetchingSource } from "../motion/settle";
import { osReduced, setReducedSource, setSpeedSource } from "../motion/tokens";
import type { Lang } from "../prefs/types";
import { usePrefs } from "../prefs/usePrefs";
import { V2Context, type V2Ctx } from "../ui/context";
import { BadgeWorld } from "../ui/TaskBadge";
import { langHoldFlush, langHoldOpen, langHoldRelease, langSwitch } from "./anim/lang";
import { pageEnter, pageLeave, resetPageAnim } from "./anim/page";
import { ensureMobileFonts } from "./fonts";
import { Now } from "./pages/Now";
import { Plan } from "./pages/Plan";
import { Stats } from "./pages/Stats";
import { Tasks } from "./pages/Tasks";
import { Timeline } from "./pages/Timeline";
import { M_PAGES, parseMRoute, type MPage, type MRoute } from "./route";
import "./styles/m.css";
import "../styles/ov.css";   // after the shell sheet: world-driven legacy tokens + z map
import { clearMobileBg, themeChanged, useMobileTheme, type ThemeChoice } from "./theme";
import { TabBar } from "./ui/TabBar";
import { TopBar } from "./ui/TopBar";

/** The pages that exist. A route to one that does not (yet) shows 此刻. */
export const PAGES: Partial<Record<MPage, ComponentType<{ route: MRoute }>>> = { now: Now, tl: Timeline, plan: Plan, tasks: Tasks, stats: Stats };

export default function MobileApp() {
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash, () => "");
  const parsed = useMemo(() => parseMRoute(hash), [hash]);
  const route: MRoute = PAGES[parsed.page] ? parsed : { ...parsed, page: "now", param: null };
  const { prefs, setPrefs, resetPrefs } = usePrefs();
  const lang = prefs.lang;
  const theme = useMobileTheme();   // exactly one instance: the shell owns it, TopBar only toggles it
  useTasks();   // feeds the badge registry so any page — #/m/plan opened directly — shows stored badges (as V2App)
  const qc = useQueryClient();
  const tabs = M_PAGES.filter((p) => PAGES[p]);
  // MR2 (设计 §4.1): the tab being shown, read by the leaving page's ref cleanup. The ref callback is stable: a new one
  // per render would run the old one's cleanup (a ghost) on every render.
  const tab = useRef(0);
  tab.current = tabs.indexOf(route.page);
  const mainRef = useRef<HTMLElement | null>(null);
  const mainEl = useCallback((el: HTMLElement | null) => {
    mainRef.current = el;
    return el ? () => pageLeave(el, tab.current) : undefined;
  }, []);
  useLayoutEffect(() => { pageEnter(mainRef.current, tab.current); }, [route.page]);
  useLayoutEffect(() => resetPageAnim, []);

  useLayoutEffect(() => {
    const h = document.documentElement, oldLang = h.lang, oldTitle = document.title;
    h.classList.add("m");
    setSpeedSource(() => 1);   // no speed setting on the phone: d() unscaled, like its CSS (a desktop tab may have set one)
    ensureMobileFonts();
    return () => { h.classList.remove("m"); delete h.dataset.mTheme; h.lang = oldLang; document.title = oldTitle; };
  }, []);
  // MT1 (设计 §4.3): a change, not the first paint, transitions the colours
  const shownTheme = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (shownTheme.current !== null && shownTheme.current !== theme.resolved) themeChanged();
    shownTheme.current = theme.resolved;
    document.documentElement.dataset.mTheme = theme.resolved; clearMobileBg();
  }, [theme.resolved]);
  useLayoutEffect(() => { document.documentElement.lang = htmlLang(lang); }, [lang]);
  // 动效开关 (motion §10): the same injected reduced() as the desktop; html.rm stops CSS motion
  const animOff = useRef(false);
  animOff.current = prefs.anim === "off";
  useLayoutEffect(() => { setReducedSource(() => osReduced() || animOff.current); return () => setReducedSource(osReduced); }, []);
  useLayoutEffect(() => {
    const h = document.documentElement;
    h.classList.toggle("rm", prefs.anim === "off");
    return () => h.classList.remove("rm");
  }, [prefs.anim]);
  // motion settle: how many queries are fetching per scope, installed once for the shell (as V2App): the language hold
  // counts "lang", a day / range intent "intent"; the hold never replaces it
  useLayoutEffect(() => {
    setFetchingSource((sc) => qc.isFetching({ predicate: sc === "lang" ? notPrefs : inIntentScope }));
    return () => setFetchingSource(() => 0);
  }, [qc]);
  // ML2 data wave (设计 §5.4): the hold opens here, before useApiLang's refetch goes out; the theme key lets it go
  // first; leaving the shell releases it without a fade. Known gap L5 (设计 §5.5): see m/anim/lang.ts
  useLayoutEffect(() => { langHoldOpen(qc); }, [lang, qc]);
  useLayoutEffect(() => () => langHoldRelease(), []);
  const setThemeChoice = theme.setChoice;
  const setTheme = useCallback((c: ThemeChoice) => { langHoldFlush(); setThemeChoice(c); }, [setThemeChoice]);
  useApiLang(lang);
  // ML2 (设计 §5.2): the key's centre is the ripple's; under reduced motion the switch is at once
  const setLang = useCallback((l: Lang, origin?: Element | null) => {
    const change = () => setPrefs((p) => ({ ...p, lang: l }));
    if (!langSwitch(origin, change)) change();
  }, [setPrefs]);
  const ctx = useMemo<V2Ctx>(() => ({ prefs, lang, setPrefs, resetPrefs, setLang }), [prefs, lang, setPrefs, resetPrefs, setLang]);
  const Page = PAGES[route.page] ?? Now;

  return (
    <V2Context.Provider value={ctx}>
      <div className="m-app">
        <TopBar page={route.page} theme={{ choice: theme.choice, setChoice: setTheme }} />
        <main className="m-main" key={route.page} ref={mainEl}>
          <BadgeWorld.Provider value={theme.resolved === "dark" ? "ura" : "omote"}><Page route={route} /></BadgeWorld.Provider>
        </main>
      </div>
      <TabBar page={route.page} pages={tabs} />
      <ToastHost />
    </V2Context.Provider>
  );
}
