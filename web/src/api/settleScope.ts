import { PREFS_KEY } from "../prefs/usePrefs";
import { keys } from "./queries";

/** The queries an in-page trigger's settle waits for (motion/settle, scope "intent"): everything but prefs (a write's
 *  own echo), the 5-minute machine-run poll and the report composer (its own long generate loop). Desktop only. */
export const inIntentScope = (q: { queryKey: readonly unknown[] }): boolean => {
  const [k0, k1] = q.queryKey;
  if (k0 === PREFS_KEY[0] || k0 === "compose") return false;
  return !(k0 === keys.machineRuns[0] && k1 === keys.machineRuns[1]);
};
/** The language switch's second wave waits for every refetch but prefs (useApiLang's own predicate). */
export { notPrefs } from "./useApiLang";
