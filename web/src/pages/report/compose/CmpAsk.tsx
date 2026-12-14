import { useId, type ReactNode } from "react";
import { t } from "../../../i18n/t";
import { useV2 } from "../../../ui/context";
import { ActionBar } from "../../../ui/ov/parts";
import { Window } from "../../../ui/ov/Window";

/** The composer's ask before an action that would lose or misstate something (stale text before ↓ PDF, regenerating
 *  over edits) — shared by the 週報's ↓ PDF and the composer (overlays §2.10): a small B window, focus on its first
 *  cell, Esc / the scrim / [ESC] cancel. `actions` are the bar's cells (OvBtn, or an `a.ov-btn` for a link); where one
 *  is destructive (regenerate over edits) the safe cell goes first, so focus starts there. */
export function CmpAsk({ open, onCancel, message, actions }: { open: boolean; onCancel: () => void; message: string; actions: ReactNode }) {
  const { lang } = useV2();
  const id = useId(), msg = `${id}-m`;
  return (
    <Window open={open} onClose={onCancel} label={t(lang, "ov.confirm.ask")} role="alertdialog" kicker={t(lang, "ov.confirm.ask")}
      id={id} describedBy={msg} className="ov-cf cmp-ask" width={440}
      initialFocus={() => document.getElementById(id)?.querySelector<HTMLElement>(".ov-bar .ov-btn") ?? null}
      actions={<ActionBar>{actions}</ActionBar>}>
      <div id={msg} className="m">{message}</div>
    </Window>
  );
}
