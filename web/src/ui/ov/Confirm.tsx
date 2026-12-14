import { useId, useRef, type ReactNode } from "react";
import { t } from "../../i18n/t";
import { useV2 } from "../context";
import { ActionBar, OvBtn } from "./parts";
import { Window } from "./Window";

export interface ConfirmProps {
  open: boolean; onCancel: () => void; onConfirm: () => void;
  title: string;                 // kicker, e.g. t(lang,'ov.confirm.delete')
  message: ReactNode;            // consequence sentence(s); only the danger clause wrapped in <b> (the window's description)
  confirmLabel: string; danger?: boolean;   // default true
  busy?: { done: number; total: number } | boolean;  // shows 「进行中 n/m」 / disables both buttons; stays open
}

/** The one confirm (spec §2.5, mockup ④): a small B window stacked above whatever opened it (a drawer), so one Esc
 *  closes only this; focus starts on 取消 and goes back to what had it at open — the call sites focus their trigger
 *  in its click (Safari never focuses a clicked button). Busy: both cells disabled, Esc / scrim / 取消 do nothing,
 *  and it stays open until the caller closes it (the hide-directory batch's 进行中 n/m). Kept mounted by the
 *  callers (`open` flips) so the exit frames play. */
export function Confirm({ open, onCancel, onConfirm, title, message, confirmLabel, danger = true, busy = false }: ConfirmProps) {
  const { lang } = useV2();
  const cancel = useRef<HTMLButtonElement>(null), msg = useId();
  const working = busy !== false;
  const close = () => { if (!working) onCancel(); };
  return (
    <Window open={open} onClose={close} label={title} role="alertdialog" kicker={title} width={400} className="ov-cf"
      describedBy={msg} closeDisabled={working}
      initialFocus={() => cancel.current}
      actions={
        <ActionBar>
          <OvBtn ref={cancel} disabled={working} onClick={close}>{t(lang, "ov.cancel")}</OvBtn>
          <OvBtn kind={danger ? "danger" : "primary"} disabled={working} onClick={onConfirm}>{confirmLabel}</OvBtn>
        </ActionBar>
      }>
      <div id={msg} className="m">{message}</div>
      {typeof busy === "object" && <div className="busy" role="status">{t(lang, "ov.busy", { a: busy.done, b: busy.total })}</div>}
    </Window>
  );
}
