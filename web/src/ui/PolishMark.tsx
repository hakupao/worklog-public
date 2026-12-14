import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { api } from "../api/client";
import { ownRefetch } from "../api/dataChange";
import type { PolishEntity, PolishMeta } from "../api/types";
import { toast } from "../components/Toast";
import { t } from "../i18n/t";
import { useV2 } from "./context";
import { diagIdOf, withDiag } from "../diag/report";
import { ghostAt } from "../motion/ghost";
import { DUR } from "../motion/tokens";

/** After 还原 / 恢复润色 the server redoes the field in the background (one model call, seconds): refetch at each of these delays (ms after the click). The timers deliberately outlive the component: the QueryClient is app-wide. */
export const POLISH_REFETCH_SCHEDULE_MS = [5_000, 15_000, 30_000, 60_000];
export const overridePolishId = (week: string, sheet: string, row_key: string, column: string) =>
  [week, "weekly", sheet, row_key, column].join("\u001f");
export const digestPolishId = (week: string, day: string) => `${week}\u001f${day}`;

/** 「润」 after a polished field (input polish §8): opens the raw text with 还原; a restored field shows 「原」 with
 *  恢复润色. Nothing without meta. A sibling of the field's editor, never inside its button. */
export function PolishMark({ meta, entity, entityId, field }: {
  meta: PolishMeta | undefined; entity: PolishEntity; entityId: string; field: string;
}) {
  const { lang } = useV2();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const timers = useRef<number[]>([]);
  const pop = useRef<HTMLSpanElement>(null);
  if (!meta) return null;
  // as a popover (§9): it opens with mo-in over tap (v2.css); a close leaves its copy fading out in place over tap
  const close = () => { ghostAt(pop.current, DUR.tap); setOpen(false); };
  const flip = async () => {
    setBusy(true);
    try {
      await api.pinPolish(entity, entityId, field, !meta.pinned);
      close();
      timers.current.forEach((id) => window.clearTimeout(id));
      timers.current = POLISH_REFETCH_SCHEDULE_MS.map((ms) => window.setTimeout(() => { void ownRefetch(() => qc.invalidateQueries()); }, ms));
    } catch (err) {
      toast.error(withDiag(t(lang, "pm.failed"), diagIdOf(err)));
    } finally { setBusy(false); }
  };
  const label = t(lang, meta.pinned ? "pm.raw" : "pm.polished");
  return (
    <span className="pm">
      <button type="button" className={`pm-k${meta.pinned ? " raw" : ""}`} aria-label={label} aria-expanded={open}
        title={label} onClick={() => (open ? close() : setOpen(true))}>{meta.pinned ? "原" : "润"}</button>
      {open && (
        <span ref={pop} className="pm-pop" role="group" aria-label={label}>
          {!meta.pinned && <span className="pm-raw">{t(lang, "pm.rawText", { t: meta.raw })}</span>}
          <button type="button" className="pm-b" disabled={busy} onClick={() => void flip()}>
            {t(lang, meta.pinned ? "pm.repolish" : "pm.restore")}
          </button>
        </span>
      )}
    </span>
  );
}
