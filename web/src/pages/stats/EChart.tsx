import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { glyphOf, t } from "../../i18n/t";
import { enter } from "../../ink/fx";
import { loadPixelFont, pixelFontLoading } from "../../led/fonts";
import { reducedMotion } from "../../led/motion";
import { langFadeAt } from "../../motion/langFade";
import { d, DUR, reduced } from "../../motion/tokens";
import type { World } from "../../prefs/types";
import { useV2 } from "../../ui/context";
import { Led } from "../../ui/Led";
import { Lit } from "../../ui/ov/parts";
import { C } from "../../ui/palette";
import { getHoverTask, setHoverTask, subscribeHover } from "../../ui/hover";
import { isModuleHidden } from "../../world/modules";
import { useTaskBadgesVersion } from "../../ui/taskBadges";
import { useWorld } from "../../world/store";
import { isWorldSettling, vtWait } from "../../world/transitions";
import { useReveal } from "./useReveal";
import type { EChartsType } from "./viz/echarts";
import { themeOf, tooltipOf, withPixelFace, type EChartsOptionLike } from "./viz/echarts-theme";

type Item = { task?: string | null } | null | undefined;
/** Top-level option keys that are settings, not components (replaceMerge takes component types only). */
const NOT_COMPONENT = /^(animation\w*|backgroundColor|textStyle|color|useUTC|darkMode|blendMode|hoverLayerThreshold|stateAnimation|progressive\w*|richInheritPlainLabel)$/;
/** Series carry no ids: give them their index, so replaceMerge pairs old and new instead of rebuilding them. */
const withIds = (ss: unknown) => (Array.isArray(ss) ? ss.map((x, i) => ({ id: `s${i}`, ...(x as object) })) : ss);

/** The ECharts chunk, fetched once for every chart on the page; a failed fetch is forgotten (F5), so the next chart
 *  mounted — the view entered again — tries again. */
let chunk: Promise<typeof import("./viz/echarts")> | null = null;
const loadChunk = () => (chunk ??= import("./viz/echarts").catch((e: unknown) => { chunk = null; throw e; }));

/** One ECharts chart on the board (U19, brief assumption 8). The ECharts chunk loads on first use; the chart is built
 *  on the world's theme and rebuilt (dispose + init) when the world changes; the first `option(world, cost)` is set
 *  whole (notMerge) with ECharts' own entrance off — 里 fades the box in with the view's reveal, 表 brings its canvas in
 *  once like the hand-drawn views — and later ones tween into it (§8). `cost` = stats.cost not hidden. The option is set again only when its content changed
 *  (functions aside, compared as JSON) or the pixel font arrived: a refetch that derives the same data keeps the
 *  brush, dragged nodes and force layout. `onHoverTask`: items carrying a `task` field write it to the page's hover
 *  store (and clear only what this chart wrote), and the store highlights every item of the hovered task. */
export function EChart({ option, height, label, onHoverTask }: {
  option: (world: World, cost: boolean) => EChartsOptionLike; height: number; label: string; onHoverTask?: boolean;
}) {
  const { prefs, lang } = useV2(), world = useWorld();
  const cost = !isModuleHidden("stats.cost", prefs.omote.hide, world);
  const p = useReveal();
  const ref = useRef<HTMLDivElement>(null);
  const [chart, setChart] = useState<EChartsType | null>(null);
  const [failed, setFailed] = useState(false);
  const entered = useRef(false);
  const last = useRef<{ chart: EChartsType; sig: string; font: number; opt: EChartsOptionLike } | null>(null);
  // DL: the language fade taken for a new option, released after the (maybe deferred) setOption (设计 §7.2)
  const fade = useRef<(() => void) | null>(null);
  // §7: the world VT's update callback (while it settles) waits, capped, until the rebuilt chart has its new-theme option
  const settled = useRef<(() => void) | null>(null);
  const release = () => { settled.current?.(); settled.current = null; };

  useEffect(() => {
    let live = true, c: EChartsType | null = null;
    if (isWorldSettling()) vtWait.add(new Promise<void>((r) => { settled.current = r; }));
    // a world switch after a failed load tries again: the box must be back in the DOM before the chunk resolves
    setFailed(false);
    loadChunk().then((m) => {
      if (!live || !ref.current) return;
      c = m.init(ref.current, themeOf(world), { renderer: "canvas" });
      setChart(c);
    }, () => { if (live) { setFailed(true); release(); } });
    return () => { live = false; c?.dispose(); setChart(null); release(); };
  }, [world]);

  // 里's axis labels are in the pixel font: set the option again once it has loaded. Declared before the option effect
  // on purpose: on a language change this effect asks for the new cut first, so the option effect's pixelFontLoading
  // sees it loading and waits (DL2, 设计 §7.2) instead of setting the option in the fallback face (dl-echart.test).
  const [font, setFont] = useState(0);
  useEffect(() => {
    let live = true;
    void loadPixelFont(12, glyphOf(lang)).then(() => { if (live) setFont((n) => n + 1); });
    return () => { live = false; };
  }, [lang]);

  // 里's tip kicker (.m, spec §2.6) in LED: the views' formatters return HTML strings, so the string goes into one
  // persistent element (ECharts re-appends a returned node), its .m text moves to `kick` and is drawn by a Lit portalled
  // into a persistent slot there — one board per chart, re-set per hover (`still`). 表 keeps the string untouched.
  const tipBox = useRef<{ el: HTMLDivElement; slot: HTMLSpanElement } | null>(null);
  const [kick, setKick] = useState("");
  const bv = useTaskBadgesVersion();
  const glyph = glyphOf(lang);
  const opt = useMemo<EChartsOptionLike>(() => {
    const built = option(world, cost), o = world === "ura" ? withPixelFace(built, glyph) : built, own = (o.tooltip ?? {}) as { formatter?: unknown };
    const f = own.formatter;
    const formatter = world === "ura" && typeof f === "function"
      ? (...a: unknown[]) => {
        const r: unknown = f(...a);
        if (typeof r !== "string") return r;
        const box = (tipBox.current ??= { el: document.createElement("div"), slot: document.createElement("span") });
        box.el.innerHTML = r;
        const m = box.el.querySelector(".m");
        if (m) { const text = m.textContent ?? ""; m.textContent = ""; m.appendChild(box.slot); flushSync(() => setKick(text)); }
        return box.el;
      }
      : f;
    return { ...o, tooltip: { ...tooltipOf(world), ...own, ...(formatter ? { formatter } : {}) }, animation: false };
  }, [option, world, cost, bv, glyph]);
  // A world switch disposes the old chart (the first effect's cleanup runs first) while `chart` still names it until
  // the next render: the effects below skip a disposed chart, and their cleanups do not call into one (ECharts warns).
  // Runs after the font effect above (declaration order): see there.
  useEffect(() => {
    if (!chart || chart.isDisposed()) return;
    const sig = JSON.stringify(opt), l = last.current;
    if (l && l.chart === chart && l.sig === sig && l.font === font) return;
    // DL (§7.1): a new option inside a language round — the old chart fades with the ripple (motion/langFade). Taken
    // now, at the tap (the UI wave), even if the option waits below; a later run's newer callback (the data wave) is
    // for the same fade. Released after setOption, whenever that is; a cut that never comes is ended by the fade's cap.
    if (l?.chart === chart && l.sig !== sig) { const f = langFadeAt(ref.current!); if (f) fade.current = f; }
    // DL2 (设计 §7.2): 里's labels are in the 12px pixel cut — while it loads, the chart keeps its old option (first
    // load: none) and the font's arrival sets it. No release(): a world switch's VT keeps waiting (capped) until the
    // new world's first option is set. Reduced motion: set at once, as before (§7.3 第 0 条).
    if (world === "ura" && !reduced() && pixelFontLoading(12, glyphOf(lang))) return;
    last.current = { chart, sig, font, opt };
    const ids = "series" in opt ? { series: withIds((opt as { series?: unknown }).series) } : {};
    // §8: the chart's first option draws at once (the stats reveal brings it in); later ones (a range, a filter, the
    // language) tween over base, merged into the series in place — a fresh notMerge build has nothing to tween from.
    // Every component either option has is replaced, not merged: one the new option drops (a legend, a visualMap, an
    // axis) is given as [] so it goes instead of lingering from the old view.
    if (l?.chart === chart && !reduced()) {
      const comps = (o: object) => Object.keys(o).filter((k) => !NOT_COMPONENT.test(k));
      const gone = comps(l.opt).filter((k) => !(k in opt));
      chart.setOption({ ...opt, ...Object.fromEntries(gone.map((k) => [k, []])), ...ids,
        animation: true, animationDuration: 0, animationDurationUpdate: d(DUR.base), animationEasingUpdate: "cubicOut" },
      { replaceMerge: [...new Set([...comps(opt), ...gone])] });
    } else chart.setOption({ ...opt, ...ids }, { notMerge: true });
    const faded = fade.current;
    fade.current = null;
    faded?.();
    release();
    // the canvas exists only after the first paint (inside setOption); 表 brings it in once, on the view's first draw
    if (entered.current) return;
    entered.current = true;
    if (world === "omote" && !reducedMotion()) enter([...ref.current!.querySelectorAll("canvas")]);
  }, [chart, opt, font]); // eslint-disable-line react-hooks/exhaustive-deps -- a world switch makes a new chart

  useEffect(() => {
    if (!chart || chart.isDisposed() || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(ref.current!);
    return () => ro.disconnect();
  }, [chart]);

  useEffect(() => {
    if (!chart || chart.isDisposed() || !onHoverTask) return;
    let mine: string | null | undefined;           // what this chart wrote (undefined: nothing)
    const over = (e: { data?: unknown }) => { const k = (e.data as Item)?.task; if (k !== undefined) { mine = k; setHoverTask(k); } };
    const out = () => { if (mine !== undefined && getHoverTask() === mine) setHoverTask(null); mine = undefined; };
    chart.on("mouseover", over);
    chart.on("mouseout", out);
    const paint = () => {
      const k = getHoverTask();
      chart.dispatchAction({ type: "downplay" });
      if (k === null) return;
      ((opt.series ?? []) as { data?: Item[] }[]).forEach((s, seriesIndex) => {
        const dataIndex = (s.data ?? []).flatMap((d, i) => (d?.task === k ? [i] : []));
        if (dataIndex.length) chart.dispatchAction({ type: "highlight", seriesIndex, dataIndex });
      });
    };
    const off = subscribeHover(paint);
    // a new chart or option (setOption with notMerge, after the effect above) drops the highlight: paint the store again
    paint();
    return () => { off(); if (!chart.isDisposed()) { chart.off("mouseover", over); chart.off("mouseout", out); } };
  }, [chart, opt, font, onHoverTask]);

  if (failed) return <div className="sv-thin"><Led ui tier={2} clip className="fill" color={C.DIM} text={t(lang, "sv.failed")} /></div>;
  return (
    <>
      <div ref={ref} className="sv-ec" role="img" aria-label={label} style={{ height, opacity: p }} />
      {world === "ura" && tipBox.current && createPortal(<Lit text={kick} role="kicker" still />, tipBox.current.slot)}
    </>
  );
}
