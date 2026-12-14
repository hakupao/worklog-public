// The Worker's cron entry point (wrangler.jsonc triggers): 2,32 past the hour refreshes the 週報 AI digests of this
// and last report week, every other trigger (*/5) runs the S1 translation sweep.
import { newDiagId, pruneDiag } from "./diag/events";
import type { Env } from "./env";
import { SWEEP_LIMIT, sweepAndRecord } from "./i18n/sweep";
import { refreshDigests } from "./report/digests";
import { reportWeekOf } from "./report/week";

export const DIGEST_CRON = "2,32 * * * *";

export async function scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
  if (controller.cron === DIGEST_CRON) {
    const now = Date.now(), weeks = [reportWeekOf(now), reportWeekOf(now - 7 * 86_400_000)];
    const diagId = newDiagId();
    ctx.waitUntil((async () => {
      for (const w of weeks) {       // one week's failure (e.g. D1) must not skip the other
        try { console.log("[digest]", w, JSON.stringify(await refreshDigests(env, w, { diagId }))); }
        catch (e) { console.error("[digest] failed", w, e); }
      }
    })());
    return;
  }
  const cleanup = new Date().getUTCMinutes() < 5;
  if (cleanup) ctx.waitUntil(pruneDiag(env.DB, Date.now()).catch((e) => console.error("[diag] prune failed", String(e))));
  // The cleanup round also prunes and may write a row: one item fewer frees the two D1 queries (budget in sweep.ts).
  ctx.waitUntil(sweepAndRecord(env, { cleanup, limit: cleanup ? SWEEP_LIMIT - 1 : SWEEP_LIMIT }, (p) => ctx.waitUntil(p))
    .then((r) => console.log("[i18n] sweep", JSON.stringify(r)), (e) => console.error("[i18n] sweep failed", e)));
}
