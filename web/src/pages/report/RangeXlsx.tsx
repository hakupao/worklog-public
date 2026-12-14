import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { api, rangeXlsxHref } from "../../api/client";
import { ownRefetch } from "../../api/dataChange";
import type { RangeBounds } from "../../api/types";
import { keys } from "../../api/queries";
import { reportWeekDates, reportWeekOf, shiftWeek } from "../../lib/jst";
import { t } from "../../i18n/t";
import { LANGS, type Lang } from "../../prefs/types";
import { useV2 } from "../../ui/context";
import { layersAbove } from "../../ui/ov/layers";
import { Listbox } from "../../ui/ov/Listbox";
import { ActionBar, Lit, OvRow, OvRows } from "../../ui/ov/parts";
import { Window } from "../../ui/ov/Window";
import { weekText } from "../TimelinePage";
import { diagIdOf, withDiag } from "../../diag/report";

/** The server's cap on one range (server/src/report/range/data.ts MAX_WEEKS). */
export const RANGE_MAX_WEEKS = 52;
/** A guard against a runaway walk on odd bounds; far more weeks than the data can have. */
const WALK_CAP = 1000;

/** Every week key from `first` to `last`, newest first. */
function weeksOf(first: string, last: string): string[] {
  const out: string[] = [];
  for (let w = last; out.length < WALK_CAP; w = shiftWeek(w, -1)) {
    out.push(w);
    if (w <= first) break;
  }
  return out;
}

/** A week row: the year, then the toolbar's week label (a range may cross a new year). */
export const optionText = (lang: Lang, w: string) =>
  `${w.slice(0, 4)} · ${weekText(lang, { bands: reportWeekDates(w).map((date) => ({ date })) }, w)}`;

/** The weeks the range panel offers, read by the 週報's control line once ↓ xlsx is enabled (`on`), so they are
 *  usually there when the panel opens. No retries: the panel says the first failure, and opening it again asks again. */
export const useRangeBounds = (on: boolean) =>
  useQuery({ queryKey: keys.rangeBounds(), queryFn: api.rangeBounds, enabled: on, retry: false });

const W = 380;

/** ↓ xlsx's panel (spec 2026-10-13 §3): 起始周 / 结束周 between the first week with data and the last report week,
 *  the export language (starting from the toolbar's), and 下载 — a plain link, for the Access 302 reason in
 *  ReportPage's xlsx comment. A range from after to, or over 52 weeks, has no link: a disabled cell and the reason.
 *  A non-modal B window (overlays §2.10) right-aligned under its key (the key's rect at open), portalled. Esc (not one
 *  that ends an IME composition — Window's guard) and a pointer press outside the panel and its key close it; Esc
 *  goes no further (the key's own Esc is ReportPage's). `id` is the key's aria-controls. ReportPage keeps it mounted
 *  and flips `open` (the exit plays); the body mounts with the window, keyed per open, so each open starts from the
 *  defaults and the toolbar's language and asks again after a failure. */
type Props = {
  id: string; bounds: UseQueryResult<RangeBounds>; dlLang: Lang; onDownload: () => void; onClose: (refocus: boolean) => void;
  keyRef: RefObject<HTMLElement | null>;
};
export function RangeXlsx({ open = true, ...p }: Props & { open?: boolean }) {
  const { lang } = useV2();
  // the key's rect at each open, kept through the close so the exit plays in place
  const at = useRef<DOMRect | null>(null);
  const measured = useMemo(() => {
    const k = open ? p.keyRef.current?.getBoundingClientRect() : null;
    if (!k || !k.height) return null;
    const left = k.right - W;
    return { left, right: k.right, top: k.top, bottom: k.bottom, width: W, height: k.height, x: left, y: k.top, toJSON() {} } as DOMRect;
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  if (open) at.current = measured;
  const [gen, setGen] = useState(0), [was, setWas] = useState(open);
  if (open !== was) { setWas(open); if (open) setGen((g) => g + 1); }
  return (
    <Window open={open} modal={false} onClose={() => p.onClose(true)} id={p.id} className="rx" label={t(lang, "rp.rx.title")}
      title={t(lang, "rp.rx.title")} anchor={at.current} width={W}>
      <RangeBody key={gen} {...p} />
    </Window>
  );
}

function RangeBody({ id, bounds, dlLang, onDownload, onClose, keyRef }: Props) {
  const { lang } = useV2();
  const b = bounds.data;
  const weeks = useMemo(() => {
    if (!b || typeof b.last !== "string") return null;
    const first = b.first ?? reportWeekOf();
    return weeksOf(first <= b.last ? first : b.last, b.last);
  }, [b]);
  const [pick, setPick] = useState<{ from: string; to: string } | null>(null);
  const [xLang, setXLang] = useState<Lang>(dlLang);
  // a pick the weeks no longer have (a re-read across a week boundary) is dropped for the defaults:
  // to = last, from = max(first, last − 51 weeks), so never over 52 weeks
  const picked = pick && weeks?.includes(pick.from) && weeks.includes(pick.to) ? pick : null;
  const from = picked?.from ?? (weeks ? weeks[Math.min(weeks.length, RANGE_MAX_WEEKS) - 1] : null);
  const to = picked?.to ?? weeks?.[0] ?? null;

  // its own outside test, not Window's onOutside: a press on the key is outside the window, and closing there would
  // let the key's click open it again
  useEffect(() => {
    const away = (e: PointerEvent) => {
      const n = e.target as Node, el = document.getElementById(id);
      // a press in a layer above the window (a week list's popup, portalled to <body>) is inside it
      if (el && !el.contains(n) && !keyRef.current?.contains(n) && !layersAbove(el).some((l) => l.contains(n))) onClose(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [onClose, keyRef, id]);
  // the weeks usually arrive after the open (Window has focused itself): then the first week picker takes it
  useEffect(() => { if (weeks) document.getElementById(id)?.querySelector<HTMLElement>("[role=combobox]")?.focus(); }, [weeks, id]);
  // a failure stays until asked again: opening the panel is that ask
  useEffect(() => { if (bounds.isError) void ownRefetch(() => bounds.refetch()); }, []);

  // weeks is newest first: the range's length is from's index − to's index + 1
  const n = weeks && from && to ? weeks.indexOf(from) - weeks.indexOf(to) + 1 : 0;
  const why = n < 1 ? "rp.rx.order" : n > RANGE_MAX_WEEKS ? "rp.rx.tooMany" : null;
  const select = (label: "rp.rx.from" | "rp.rx.to", value: string, set: (w: string) => void) => (
    <OvRow label={t(lang, label)}>
      <Listbox<string> label={t(lang, label)} value={value} onChange={set} options={weeks!.map((w) => ({ value: w, label: optionText(lang, w) }))} />
    </OvRow>
  );
  const ok = weeks && from && to;
  return (
    <>
      {!ok
        ? bounds.isError
          ? <p className="why" role="alert">{withDiag(t(lang, "rp.rx.failed"), diagIdOf(bounds.error))}</p>
          : <p className="wait" role="status">{t(lang, "now.loading")}</p>
        : <OvRows>
            {select("rp.rx.from", from, (w) => setPick({ from: w, to }))}
            {select("rp.rx.to", to, (w) => setPick({ from, to: w }))}
            <OvRow label={t(lang, "rp.rx.lang")}>
              <div className="lng" role="group" aria-label={t(lang, "rp.dl.lang")}>
                {LANGS.map((l) => (
                  <button key={l} type="button" className={xLang === l ? "on" : undefined} aria-pressed={xLang === l} onClick={() => setXLang(l)}>
                    <Lit text={t(lang, `lang.${l}`)} role="btn" />
                  </button>
                ))}
              </div>
            </OvRow>
            {/* always mounted, so a reason is announced when it appears */}
            <p className="why" role="status">{why ? t(lang, why) : ""}</p>
          </OvRows>}
      {/* in the body (it owns the picks), still the window's last child: where Window's actions would sit */}
      {ok && (
        <ActionBar>
          {why
            ? <button type="button" className="ov-btn p rx-go" aria-label={t(lang, "rp.rx.go")} disabled><Lit text={t(lang, "rp.rx.go")} role="btn" /></button>
            : <a className="ov-btn p rx-go" aria-label={t(lang, "rp.rx.go")} href={rangeXlsxHref(from, to, xLang)} download onClick={() => { onDownload(); onClose(true); }}>
                <Lit text={t(lang, "rp.rx.go")} role="btn" />
              </a>}
        </ActionBar>
      )}
    </>
  );
}
