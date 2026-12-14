# Sunday-first weeks (周口径) — design

Date: 2026-10-27.

Status: **draft, awaiting user approval**.

Base: `main` at `8ce65ad`.

Follows phase 1 (display only): `4ff736e` and `8ce65ad`. In phase 1 the calendars (此刻 month grid, 统计 日历热力) started
running Sunday first.

Tier: **3**. It is multi-day, touches server + web + Go collector, needs a `wl` release and a Win11 runbook, and
changes the meaning of stored week keys.

Project record: `docs/projects/2026-10-27-sunday-weeks/`.

## 1. Why

The user reads a Sunday-first wall calendar every day. Since phase 1, the app's calendars match it, but every other
"week" in the app still runs Monday→Sunday (ISO). Two places bother the user most:

- **The home page (此刻).**
  - On a Sunday, the date block says W43 while the highlighted month row says W44. Phase 1 accepted this as an
    interim state.
  - "This week" data (plan items, 未关联, the timeline link) still counts that Sunday as part of the previous week.
- **The 週報 page.** This is what the user looks at when thinking "this week". That page still shows Sat→Fri (see
  §3, N1).

The user's words (10/27): 「首页的界面。还有就是周报界面。我平时看日历看习惯了」.

**Success:** wherever the app says "this week", "W44" or "previous week" outside the report, it means the same seven
days as the user's wall calendar: Sunday through Saturday. A Sunday is never filed under the previous week.

## 2. Decisions already made by the user

| # | Decision | When |
|---|---|---|
| U1 | Scope is 「全部」. That covers the timeline, plan, stats weekly views, 此刻, mobile and the Go collector. | 10/26 |
| U2 | 週報 stays **Sat→Fri** (`server/src/report/week.ts`). The report period is the one handed to the 依頼元. | 10/26 |
| U3 | Week keys keep the `YYYY-Wnn` format. A Sunday-first week is numbered by **the ISO number of its Monday**, so Sun 10/25 – Sat 10/31 = `2026-W44`. This matches the phase 1 row labels. | 10/26 |
| U4 | Tier 3, with a written spec first. | 10/26 |
| U5 | Enough questions; write the spec (10/27: 「现在已经足够」). The report keeps Sat→Fri as decided in U2. | 10/27 |

## 3. Goals, non-goals, anti-goals

**Goals**

- G1. One definition of "week of a date", `weekOf(d) = isoWeek(d + 1 day)`, used everywhere outside the report: server,
  web, mobile, demo and collector. A week key's days are `Monday(key) − 1 … Monday(key) + 5` (Sun..Sat).
- G2. On 此刻, the date block's W equals the highlighted month row's W on every day, including Sundays.
- G3. The timeline week view, plan "this week", stats `week` preset and weekly rows, AI weekly review, hints links and
  mobile pages all show Sun..Sat.
- G4. Weekday-ordered displays put Sunday first: rhythm heatmap rows, fingerprint, weekday view, timeline columns, stats
  daily axis ticks, terrain week labels, stream/compute week bands.
- G5. The collector's weekly review covers Sun..Sat and is due once Sunday 00:00 JST starts the new week.

**Non-goals**

- N1. 週報, xlsx range report, PDF composer, report digests and overrides keep Sat→Fri and their current keys (U2). On
  the 週報 page, only the order in which days are *displayed* may change. Changing that is not required.
- N2. No rewrite of stored rows. Old `plan_items.week` and `weekly_reviews.week` rows keep the Mon..Sun meaning they
  were written with (§5).
- N3. The February 4-row month grid edge case (next one 2037-02; TimeStrip handles only 5–6 rows) stays a separate
  issue.
- N4. No user setting to choose Monday vs Sunday. Sunday-first is the only mode.
- N5. `collector/internal/py/pytime` "W" parsing is a Python-parity port, not week semantics. Leave it.

**Anti-goals** (failure even if the tests pass)

- A1. 週報 silently shifting to Fri→Thu. `reportWeekRange` and `reportWeekDates` are derived from the ISO Monday helpers
  by subtracting 2 days. Editing those helpers in place breaks the report.
- A2. A week whose AI review is never generated, because the collector's due-bucket and its "previous week" disagree
  (§6).
- A3. A Sunday-created plan item showing as stale (過期) the same day.
- A4. Stats weekly rows all showing "partial" because server buckets and web `weekRows` use different definitions.
- A5. The timeline dropping `?day=<Sunday>` because the day "isn't in this week".

## 4. The definition

| Thing | Rule |
|---|---|
| Week of a date `d` | `isoWeek(d + 1)`. Mon–Sat give the same key as before. Only Sunday moves, to the following key. |
| Days of key `K` | `isoMonday(K) − 1` (Sunday) through `isoMonday(K) + 5` (Saturday) |
| Week start instant | Sunday 00:00 JST. The timeline keeps its 0:00 day start. |
| Valid keys | Unchanged: the set of ISO keys, including W53 years |
| Year edges | Fall out of the rule. Sun 2026-12-27 → `2026-W53`. Sun 2027-01-03 → `2027-W01`. |

**New helpers sit beside the ISO ones** and do not replace them, because of A1.

- Server `server/src/jst.ts`: add a Sunday-first range and week-of. The ISO `weekRange` / `isoWeekOf` stay for
  `report/week.ts`, `report/range/*` and format checks.
- Web `web/src/lib/jst.ts`: likewise. `mondayOfWeek` stays for `reportWeekDates`.
- Collector: a Sunday-first week-of and bounds in one place, shared by `api/store.go` `ThisWeek`, `harvest/tiers.go`
  `WeekBucket` and `review` `PreviousWeek` / `WeekBounds`.

Naming is the builder's call. Every *non-report* caller of the ISO helpers must be moved; any that remain need a
one-line reason in the code. Some places compute Mondays by hand (`predict/rules.ts` `weekDates` / `rangeDates`,
`stats/range.ts` `mondayOf`, `cal/calendar.ts`). So the re-grep also covers `weekdayOfDate`, `getUTCDay` and
`% 7` arithmetic, not only the helper names.

## 5. Stored data

| Store | Written by | After this change | Old rows |
|---|---|---|---|
| `plan_items.week` (0007) | `routes/plan-items.ts` POST and horizon PATCH; web ItemDrawer "keep" | `weekOf(today)`. `stale = row.week < weekOf(today)` | Kept. An old item's key still sorts correctly. |
| `weekly_reviews.week` (0005, PK) | collector `wl review` via `POST /api/reviews` (INSERT OR IGNORE) | Key K covers Sun..Sat | Kept as Mon..Sun. In the switch week, the first new review overlaps the last old one by one Sunday. There is no gap and no key collision. The migration comment gets a note. |
| collector state `Jobs["review"]` | `harvest/tiers.go` | Sunday-first bucket | The bucket string is the same format. If it changes mid-week, the job runs once more at most, and that run is a no-op because the review already exists. |
| Report tables (digests, pdf_compose, overrides, downloads) | report code | Unchanged (N1) | — |

No D1 migration is needed. The builder may add a comment-only note to the 0005/0007 schema docs.

## 6. Server ↔ collector agreement

These must agree, or A2 happens:

- `WeekBucket` (when the review is due) and `PreviousWeek` (which week it reviews). Both are Sunday-first in the same
  release.
- `ThisWeek` (collector) and `GET /api/weeks/:week/timeline` (server) give the same Sun..Sat for a key.
  `UnassignedThisWeek` relies on this.
- `rhythm.heatmap[7][24]` row order. **My call: keep the API row order Mon=0** (it is a weekday index, not a week).
  Reorder only at display time in the web, and in the collector's `DigestRhythm`.
  - `DigestRhythm` currently dates row `d` as `monday + d`. It must date each weekday row by where that weekday falls
    in the Sun..Sat range, and list Sunday first in the prompt.
  - The golden files `digest_rhythm.json` and `prompts.json` get regenerated, and the diff is reviewed by eye.
  - This keeps an old Win11 binary and the new server compatible during rollout.

**Rollout order (my call):**

1. Server + web, which deploy on push.
2. Mac `bin/wl` the same day.
3. A tagged `wl` release, then the Win11 runbook (per the Win11 runbook convention). Win11 cutover target: within the
   same week.

Do not cut over on a Sunday or Monday, so the review job is not running in the middle of the cutover.

Mixed period, with the new Mac and an old Win11:
- The new Mac makes the review on Sunday under key K.
- The old Win11 on Monday finds K already there, and its INSERT is ignored.
- - If the Mac is off all Sunday, Win11 may write a Mon..Sun review for K. That is acceptable. Recovery is
  `wl review K --force`.
- If the Win11 cutover slips past a Sunday, only that day's `UnassignedThisWeek` count printed by the old binary looks
  at the previous week. That is accepted.

`wl review <old K> --force` with the new binary regenerates K as Sun..Sat and replaces the old Mon..Sun text. No guard
is added; the CLI help says so (my call).

## 7. Surfaces to change

An inventory was done 10/27; file:line references are as of `8ce65ad`. The builder re-greps before planning.

**Server**
- `routes/weeks.ts`: timeline day range Sun..Sat.
- `routes/plan-items.ts`: week key and stale.
- `dashboard/stats.ts`: `timeStats.weekly` buckets.
- `dashboard/hints.ts`: `weekLinks`.
- The rhythm `weekend` flag (weekday ≥ 5) is unchanged.
- `routes/reviews.ts`: validation only.

**Web**
- `lib/jst.ts`: `currentWeek`, `weekOfDate`, `weekDates` and `weekLabel` become Sunday-first. `shiftWeek` and
  `isValidWeek` are unchanged, since the key set is the same. The private `weekLabelOfDay` / `mondayOfWeek` and the
  `report*` helpers stay ISO (A1).
- Timeline: `timeline/state.ts`, `TimelinePage.tsx`, `timeline/week.ts`. Columns run Sun..Sat. Empty-weekend hiding
  hides a leading Sunday and a trailing Saturday.
- Plan: `usePlanData.ts`, `Timetable.tsx`, `ItemDrawer.tsx`. `plan/layout.ts` `weekdaysOf` stays Mon–Fri as working
  days (my call). Only the surrounding week is Sun..Sat. On a Sunday it returns the Mon–Fri of the week that is
  *starting* (G1). The strip is empty that day; that is accepted (my call).
- Stats:
  - `range.ts` `week` preset; `sections.ts` `weekRows` and heatmap row order;
  - `viz/day.ts` helpers; `viz/stream.ts`, `viz/compute.ts`, `viz/fingerprint.ts`, `viz/weekday.ts`, `stats/daily.ts`
    ticks, `viz/terrain.ts` labels, `ReviewSec.tsx`, `AiCol.tsx`;
  - `viz/calendar.ts` `deriveCalendar`: the `sunday` option becomes the default, or goes away.
- 此刻 / predict:
  - the date block W (G2) comes from `cal.ephemeris(today).isoWeek` (`now/TimeStrip.tsx`, `cal/calendar.ts`
    `isoWeek` / `ephemeris`), not from `lib/jst.ts`. `useNowData.ts` holds the current and previous week;
  - `predict/snapshot.ts`, `predict/rules.ts` (2-week unlinked window, `unlinked:`/`nextweek:` targets), `now/cost.ts`;
  - `TimeStrip.tsx` row labels already follow U3.
- Mobile: `m/pages/statsRange.ts`, `Now.tsx`, `Timeline.tsx`, `Stats.tsx`.
- Links: `NoteForm.tsx`, `NotePanel.tsx`, `TaskDrawer.tsx`, `DayDrawer.tsx`.
- 週報 page: `report/useReportData.ts` fetches timelines for the Saturday's week and for `week`. Under Sun..Sat these
  are still exactly the two weeks that Sat→Fri touches. Verify with a test, and do not change behaviour.

**Demo** (`web/demo/seed/*`, `predict/scenarios.ts`)
- `seed/index.ts` groups sessions by ISO week and throws on a session that is "not on the W timeline". Sunday sessions
  will trip it.
- Move the seed to `weekOf`. Keep the fictional data valid.

**Collector**
- `api/store.go` `ThisWeek`;
- `harvest/tiers.go` `WeekBucket`;
- `review/review.go` `PreviousWeek`, `WeekBounds`, `Run` (previous review lookup `K − 1`), `DigestRhythm`;
- `cli/jobs.go` `wl review [week]`;
- `TESTMAP.md` rows.

**Tests**
- Every test that pins Monday-first outside the report is updated to Sunday-first, with a Sunday case and a Saturday
  case added.
- Report tests (`report-week.test.ts`, `lib/jst.test.ts` report section) must pass **unchanged**. That is the A1 guard.

## 8. Verification

- V1. A cross-surface table. For 8 dates — a Sunday, a Saturday, a Monday, a mid-week day, Sun 2026-12-27, Sun
  2027-01-03, the cutover day and a W53 week — record the week key and Sun..Sat days from each of these:
  - server timeline, stats weekly, plan key, 此刻 date block, month row label, mobile;
  - collector `ThisWeek`, `WeekBucket`, `PreviousWeek`.

  Every column must match. Built from unit tests plus one prod check, kept in `evidence/`.
- V2. A4 guard. The 週報 for the current and previous week gives the same days and totals before and after, compared on
  prod.
- V3. Rule A sample check: N = 4 weeks of prod data. For each week, check the stats weekly row total against the sum of
  that week's seven timeline days (Sun..Sat). Result in `evidence/step_NN_audit.md`.
- V4. After cutover, the first Sunday 00:00 JST: the Mac generates review K for Sun..Sat. The review's day labels start
  on Sunday, and no week is left without a review.
- V5. Win11 runbook PASS: `ThisWeek` and review due on the new release, with results written back to the repo.

## 9. Left to the builder

- Helper names, file split, and whether web and server share a tested truth table.
- How the plan is split into tasks and reviews. Server+web and collector are natural halves joined by §6.
- Whether `deriveCalendar`'s `sunday` option is deleted or defaulted.
- Exact copy for any week label that reads "周一起" or similar, if such text exists.
