import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { watchDataChanges } from "./api/dataChange";
import { useTasks } from "./api/queries";
import { inIntentScope, notPrefs } from "./api/settleScope";
import { useApiLang } from "./api/useApiLang";
import { ToastHost } from "./components/Toast";
import { subscribeHash } from "./lib/hash";
import { htmlLang } from "./i18n/t";
import type { StrKey } from "./i18n/strings";
import { motion, setMotion } from "./led/motion";
import { beginOpening, endOpening } from "./motion/intent";
import { langFadeBegin } from "./motion/langFade";
import { langHoldBegin } from "./motion/langHold";
import { endPageSwitch } from "./motion/page";
import { setOrigin } from "./motion/ripple";
import { setFetchingSource } from "./motion/settle";
import { cssVars, osReduced, reduced, setReducedSource, setSpeedSource } from "./motion/tokens";
import { readOverrides, withoutOverride } from "./prefs/overrides";
import type { Lang } from "./prefs/types";
import { usePrefs } from "./prefs/usePrefs";
import { NowPage } from "./pages/NowPage";
import { PlanPage } from "./pages/PlanPage";
import { ReportPage } from "./pages/ReportPage";
import { SettingsPage } from "./pages/SettingsPage";
import { StatsPage } from "./pages/StatsPage";
import { TasksPage } from "./pages/TasksPage";
import { TimelinePage } from "./pages/TimelinePage";
import { UsagePage } from "./pages/UsagePage";
import { parseV2Route, replaceHash } from "./route";
import "./styles/v2.css";
import "./styles/ov.css";   // after the shell sheet: world-driven legacy tokens + z map
import { V2Context, type V2Ctx } from "./ui/context";
import { marqueeResync } from "./ui/marquee";
import { OvLedProvider } from "./ui/ov/led";
import { Shell } from "./ui/Shell";
import { useTaskBadgesVersion } from "./ui/taskBadges";
import { ensureWebFonts } from "./ui/webfonts";
import { applyWorld, resetWorldStore } from "./world/store";
import { isWorldBusy, setWorldFxSource, setWorldPersist } from "./world/transitions";

export default function V2App() {
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash, () => "");
  const route = useMemo(() => parseV2Route(hash), [hash]);
  const over = useMemo(() => readOverrides(hash), [hash]);
  const { prefs, setPrefs, resetPrefs } = usePrefs();
  const lang: Lang = over.lang ?? prefs.lang;
  const world = over.world ?? prefs.world;
  useTasks();                                                    // feeds the badge registry (client.ts); B1
  // B2: a registry change re-renders the page (render-time lineColor() reads it); no remount, so no query refetches.
  // Memoised canvas draws take the version through useCanvas / EChart / RunChart deps.
  useTaskBadgesVersion();

  // <html> belongs to v2 while it is mounted. Layout effects: set before the first paint, so neither
  // the old styles nor the wrong world ever flash.
  useLayoutEffect(() => {
    const h = document.documentElement, oldLang = h.lang, oldTitle = document.title;
    h.classList.add("v2");
    ensureWebFonts();
    setSpeedSource(() => motion.speed);
    return () => {
      h.classList.remove("v2"); h.lang = oldLang; document.title = oldTitle;
      delete h.dataset.font;
      resetWorldStore();                     // back to 里 and no data-world: the old UI never sees it
      setWorldPersist(() => {});             // an in-flight world toggle must not write prefs after unmount
      setWorldFxSource(() => "scan");
      setSpeedSource(() => 1);                // the phone shell (same tab, after a redirect) has no speed setting
      document.getElementById("wbeam")?.remove();
    };
  }, []);
  // motion settle (§4): how many queries are fetching per scope; the app opening lasts until the first data settles
  const qc = useQueryClient();
  useLayoutEffect(() => {
    setFetchingSource((sc) => qc.isFetching({ predicate: sc === "lang" ? notPrefs : inIntentScope }));
    beginOpening();
    return () => { setFetchingSource(() => 0); endOpening(); endPageSwitch(); };
  }, [qc]);
  // which answers bring new data (motion r2b 设计 §4.2): only the desktop shell watches
  useLayoutEffect(() => watchDataChanges(qc), [qc]);
  useLayoutEffect(() => { document.documentElement.lang = htmlLang(lang); }, [lang]);
  useApiLang(lang);
  useLayoutEffect(() => { document.documentElement.dataset.font = prefs.omote.font; }, [prefs.omote.font]);
  useLayoutEffect(() => { setMotion(prefs); }, [prefs]);
  // 动效开关 (§10): one reduced() for every motion path — the system setting or prefs.anim "off"; html.rm stops CSS motion
  const animOff = useRef(false);
  animOff.current = prefs.anim === "off";
  useLayoutEffect(() => { setReducedSource(() => osReduced() || animOff.current); return () => setReducedSource(osReduced); }, []);
  useLayoutEffect(() => {
    const h = document.documentElement;
    h.classList.toggle("rm", prefs.anim === "off");
    marqueeResync();                         // MQ3: clipped lines crawl only while motion is on (设计 §6.5)
    return () => h.classList.remove("rm");
  }, [prefs.anim]);
  // CSS durations follow the speed setting too (motion tokens §2); the phone shell keeps the base values
  useLayoutEffect(() => {
    const h = document.documentElement, vars = cssVars(prefs.speed);
    for (const [k, v] of Object.entries(vars)) h.style.setProperty(k, v);
    return () => { for (const k of Object.keys(vars)) h.style.removeProperty(k); };
  }, [prefs.speed]);
  // Not while a toggle runs: Dock drops ?world= right before toggleWorld, which applies the new world
  // itself (after the ink frame); re-applying the revealed prefs world here would cut that short.
  useLayoutEffect(() => { if (!isWorldBusy()) applyWorld(world); }, [world]);
  useEffect(() => {
    setWorldFxSource(() => prefs.worldFx);
    setWorldPersist((w) => {
      if (readOverrides(window.location.hash).world) replaceHash(withoutOverride(window.location.hash, "world"));
      setPrefs((p) => ({ ...p, world: w }));
    });
  }, [prefs.worldFx, setPrefs]);

  // §6: the language shown (not <html lang>) decides "already this language". A switch opens the data hold and
  // centres the ripple on the clicked key; under reduced motion it just switches.
  const setLang = useCallback((l: Lang, origin?: Element | null) => {
    const set = () => {
      if (readOverrides(window.location.hash).lang) replaceHash(withoutOverride(window.location.hash, "lang"));
      setPrefs((p) => ({ ...p, lang: l }));
    };
    if (l === lang) {
      // the key of the language already shown: nothing changes on screen. Under a ?lang= override (which the dock has
      // just dropped) the choice is still saved, so the text stays
      if (prefs.lang !== l) set();
      return;
    }
    const r = origin?.getBoundingClientRect();
    const o = r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
    motion.origin = o;
    if (!reduced()) {
      setOrigin(o); langHoldBegin();
      // a fade that throws must not keep the language from switching (cf. 设计 §5.3)
      try { langFadeBegin(); } catch (e) { console.error("[motion] language fade failed", e); }
    }
    set();
  }, [lang, prefs.lang, setPrefs]);

  const ctx: V2Ctx = useMemo(() => ({ prefs, lang, setPrefs, resetPrefs, setLang }), [prefs, lang, setPrefs, resetPrefs, setLang]);
  const titleKey = `nav.${route.page}` as StrKey;
  return (
    <V2Context.Provider value={ctx}>
      {/* overlays draw their lit roles in LED on 里 here (parts.tsx); the phone shell has no such provider (D6) */}
      <OvLedProvider>
        <Shell page={route.page} titleKey={titleKey}>
          {route.page === "settings" ? <SettingsPage /> : route.page === "now" ? <NowPage /> : route.page === "timeline" ? <TimelinePage /> : route.page === "tasks" ? <TasksPage /> : route.page === "plan" ? <PlanPage /> : route.page === "report" ? <ReportPage /> : route.page === "stats" ? <StatsPage /> : <UsagePage />}
        </Shell>
        <ToastHost />
      </OvLedProvider>
    </V2Context.Provider>
  );
}
