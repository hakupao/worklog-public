import { useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect } from "react";
import { langHoldArm } from "../motion/langHold";
import type { Lang } from "../prefs/types";
import { PREFS_KEY } from "../prefs/usePrefs";
import { setApiLang } from "./client";
import { markLanguageRefetch } from "./dataChange";

export const notPrefs = (q: { queryKey: readonly unknown[] }) => q.queryKey[0] !== PREFS_KEY[0];

/** Data text comes back in the display language (X-Lang); both shells (V2App, MobileApp) set it here. Header first,
 *  then invalidate: every refetch goes out in the new language. Prefs are not localized and a refetch would race the
 *  PUT that carries the switch (and could revert it), so they stay out. Prefs load asynchronously: the first requests
 *  go out in the default zh, and the prefs' language, once it arrives, triggers one refresh. Cancel first: a query
 *  still on its first load (no data yet) is not cancelled by a refetch, which would re-join the old-language request.
 *  On unmount the header goes away and the data is refetched without it. */
export function useApiLang(lang: Lang): void {
  const qc = useQueryClient();
  useLayoutEffect(() => {
    setApiLang(lang);
    void qc.cancelQueries({ predicate: notPrefs }).then(() => {
      // after the cancel (a cancelled fetch is reverted, never a success), before the refetch: these answers are the
      // language's, not new data (motion r2b 设计 §4.2)
      markLanguageRefetch(qc, notPrefs);
      const p = qc.invalidateQueries({ predicate: notPrefs });
      // the refetch is out now: from here on, nothing fetching means the new-language data is in (§6 second wave)
      langHoldArm();
      return p;
    });
  }, [lang, qc]);
  useLayoutEffect(() => () => { setApiLang(null); void qc.invalidateQueries({ predicate: notPrefs }); }, [qc]);
}
