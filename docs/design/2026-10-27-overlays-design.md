# Overlays (浮层) — one family in both worlds, 2026-10-27

Status: draft for approval. Tier 3 (about 33 surfaces across the desktop and mobile shells).

## 1. Why

The user, 10/27: 「表里世界的很多弹窗，下拉菜单，各种点击后弹出来的窗口，我们一直没有精雕细琢的制作。我觉得是时候要全面做一下了。」

Two concrete triggers:

- In 表, 新建案件 shows as a black dialog.
- After linking an unlinked session, the toast at the bottom right is black on black, so the message cannot be read.

The user suspected that many surfaces like these were never looked at together. The inventory confirmed it:
`docs/projects/2026-10-27-overlays/evidence/overlay-inventory.md`, plus 表/里 screenshots taken with the OS in dark mode.

Root cause of both triggers: the legacy v1 tokens (`--color-surface*`, `--color-text`, …) live in `web/src/styles.css:2-60`, together with a `prefers-color-scheme: dark` block. Nothing ever sets `data-theme`, so these surfaces follow the **OS colour scheme, not the world**. The affected surfaces are the toast, the `.dialog` TaskForm, the NoteForm, the `.task-select` outside drawers, and `.inline-edit`. The resulting matrix:

| World | OS scheme | What happens |
|---|---|---|
| 表 | dark | dark card with 表 ink: dark on dark |
| 里 | light | white slab; the info toast is light ink on white |

The user also asked to raise the drawers themselves 「抽屉也要再提一档，全部统一做」 and to include mobile.

## 2. Decisions (made by the user with rendered mockups, 10/27)

Mockups are in `docs/design/prototypes/2026-10-27-overlays/`. The backdrops were demo screenshots, which are gitignored under `docs/**/*.png`, so the pages show a blank background when opened from the repo.

| # | Decision | Source |
|---|---|---|
| D1 | Direction **B「板上开窗」** for every overlay, in both worlds. | Screen 1: the user picked B over A (refined glass) and C (glass shell with an LED inner screen). |
| D2 | B applied to the whole family: new-task window, custom dropdown, date panel, one delete confirm, tooltip, toast. | Screen 2, `b-family.html`: user 「我觉得OK」. |
| D3 | Motion **M3「滑入 + 余辉」**. | Screen 3, `b-motion.html`. |
| D4 | Mobile also goes B: light theme = 表 grammar, dark theme = 里 grammar. Gestures and bottom-sheet placement stay. | AskUserQuestion. |
| D5 | Drawers are redone too, not just the broken surfaces: 「全部统一做」. | User. |
| D6 | Mobile dark takes 里's colours, frames, dot texture and glow, but **not** the LED dot-matrix: type stays proportional, and the afterglow is CSS glow only. No LED pipeline enters `web/src/m/`. | AskUserQuestion after the builder check. |
| D7 | 里 toast: the message is in proportional type with an amber glow. The action and close cells (撤销, ✕) are in LED. This overrides the all-LED toast in `b-family.html`. | AskUserQuestion after the builder check. |

### B grammar (what every overlay obeys)

- **Square and opaque.** No rounded glass on overlays. `applyGlass`/`.lg2` leaves overlays; the Dock keeps its glass.
- **Edges.**
  - Side drawers sit flush to the right edge, full height, with a 1px rule on their inner edge.
  - Floating windows (dialog, dropdown, date panel, confirm, tip, toast) have a 1px frame.
  - 表: ink `#0f1c2e`. 里: amber `rgba(255,181,71,.45–.55)`.
- **Zones.** A 2px rule separates the head (kicker plus title) from the body. Another 2px rule separates the body from a full-width **action bar**: equal cells divided by 1px rules, with the primary cell filled.
  - 表 primary: `#0f1c2e` with white text.
  - 里 primary: an amber tint with glowing amber.
  - Danger: 表 `#b8322a`; 里 red tint with `#ff8a78`.
- **Rows.** Label and value pairs sit in a ruled grid (an 86px label column), not in floating chips.
  - Key figures (duration, turns, cost, tokens and the like) form a ruled strip of cells.
- **Surfaces.**
  - 表: paper `#fbfbfa`.
  - 里: `#07080a` with the faint 4px dot texture. The scrim is 表 `rgba(15,28,46,.18)`, 里 `rgba(0,0,0,.5)`.
- **Type.**
  - In 里, the kicker, title, key figures, row labels and action labels use the app's **LED dot-matrix** (the existing `ui/Led`/`LedLines` pipeline, not a web font; the mockups approximate it with DotGothic16). Desktop only (D6).
  - Body text and anything the user types stay in the proportional face, in both worlds.
  - 表 uses its printed type: Inter/IBM Plex with `tnum`, and mono for codes and paths.
- **Keyboard hints in the head:** `[ESC] 关闭`, and `⌘↵` on submit where a form has one.

### Surface specs (from `b-family.html`)

1. **Drawers.** Desktop has 4 mounts and 6 contents: Session, Task, Day, Item, Note and Report Cell. The shell and the head / figure strip / ruled rows / action bar layout are shared. Per-drawer content stays as it is today; only its presentation moves to the grammar.
2. **新建案件 (TaskForm).** It becomes a B window with one ruled row per field: 依頼元, 案件名, 项目, 受領日, 考え方. The bar holds 取消 and 创建, with `⌘↵` creating. It is the same component at all three mounts: TasksPage, TaskSelect and ItemDrawer.
3. **Dropdowns become custom listboxes.** This replaces native `<select>`/`<datalist>` and every select-like control:
   - TaskSelect (4 users), the 依頼元 combobox, plan `From plan…`, the 週報 xlsx From/To week, and the settings selects.
   - Typing filters the list. ↑↓ moves, ↵ picks, Esc closes.
   - Where the data allows, each row shows a right-aligned count.
   - When creation makes sense (依頼元, and TaskSelect's 新建案件), the last row is `＋ 新增「…」`.
4. **Date panel.** A typeable date field stays (`YYYY-MM-DD`, parsed and validated, so the keyboard path of today's native control is kept; my call). A button on the field opens the panel, and the panel is the custom popover that replaces the native picker. This also covers the `type=date` branches of InlineEdit and EditCell. It is Sunday-first, and weekend, 祝日 and break are coloured as the calendars do (`URA_KIND` and 表 `.k-*`). Today is underlined. The bar holds 今天 and 清空. It supports keyboard navigation.
5. **One confirm** replaces the 4 inline copies in DayDrawer, TaskDrawer, NoteDrawer and SessionDrawer.
   - It is a small B **window stacked above the drawer**, as in mockup ④ (my call, following the approved mockup).
   - It holds the consequence sentence in danger colour and a 取消 / 删除 bar. Focus starts on 取消.
   - Esc closes only the confirm. Focus then returns to the button that opened it, still inside the drawer's trap.
   - SessionDrawer's 「隐藏整个目录」 (P11) uses the same component (my call). The component therefore takes non-delete wording and a busy/progress state (「进行中 n/m」), and it stays open until the work finishes.
6. **Tooltip** (`ui/Tip`, about 20 callers): a small B window. The kicker line is in mono (表) or LED (里); the body is proportional. The 表 `.smp` pale-amber bug goes away. ECharts tooltips in 统计 use the same look and follow world switches without a page reload.
7. **Toast.**
   - Position and stacking: bottom right, above everything (above the scrim, drawers and NotePanel).
   - Layout: message, then an optional action cell such as 撤销, then ✕, with cells divided by rules.
   - Remaining time: a 2px line at the bottom.
   - Errors: the whole strip turns danger, with a `!`. No toast has a retry today (`pages/writeError.ts` only shows a message), so **no retry logic is added** (my call, per §4). The action cell supports any `ToastAction`, so a retry can be passed in later.
   - 里 type follows D7.
   - Mobile: the toast keeps its place above the tab bar.
8. **NotePanel / NoteForm (补记).** It is rebuilt in the grammar with B rows, and its date and task inputs become the custom controls. The TaskForm opened from it must not be clipped: today `.v2-note`'s transform and backdrop-filter trap the fixed backdrop.
9. **Inline edit** (about 14 users) and **EditCell**: the fields take world colours and the B field look (a ruled row with an inset focus bar). Behaviour is unchanged.
10. **Report range popover (RangeXlsx)**, the **`cmp-ask` alertdialog** and **PolishMark**: these move to the grammar. `cmp-ask` gets focus handling and Esc.
11. **Mobile sheets** (Session, Task and Plan sheets): B grammar inside the existing bottom sheet. The sheet top edge is a 2px rule instead of the iOS rounded top. The iOS-blue Save in the plan sheet becomes the primary cell. Mobile dark follows D6, so no LED type.

### Motion M3 (from `b-motion.html`)

- **Drawer open:** slides in from the right over 0.22 s with `cubic-bezier(.2,.8,.2,1)` and no overshoot.
  - In 里, the title and key figures flash a white-hot afterglow (about 0.7 s, starting at 0.18 s) that decays to their normal glow.
- **Drawer close:**
  - 里: phosphor power-off, which brightens briefly, then dims and softens over 0.45 s.
  - 表: fades out with a 24px drift over 0.3 s.
- **Floating windows** (dialog, listbox, date panel, confirm, tip) use the same family: a short fade/slide in, plus the 里 afterglow on the title or figures where they have one.
  - Listbox and tip: **no** afterglow, to keep them quick.
- **Toast:** slides up from the bottom over 0.22 s; leaves as the drawer close does.
- **Reduced motion:** `prefers-reduced-motion: reduce` turns all of it off. `v2.css:117` already does this globally; keep that true for the new rules.

## 3. Constraints that are not visual choices

- **C1 World, not OS.** No overlay may depend on `prefers-color-scheme`.
  - Drive whatever tokens remain from `html.v2[data-world]` on desktop and `html.m[data-m-theme]` on mobile, and delete the `styles.css` OS-scheme block.
  - The acceptance matrix is {表, 里} × {OS light, OS dark}, plus mobile {light, dark} × {OS light, OS dark}.
- **C2 Stacking.** Today's z-index map is: transition 50, ink-beam 40, tip and dialog-backdrop 30, drawer 26, note panel 25, scrim 24, report popover 22, dock and toast 20, m-sheet 11, m-scrim 10.
  - The toast must sit above every overlay.
  - A dialog or listbox opened from inside a drawer or the NotePanel must sit above it and must not be clipped.
  - Write the new map down in one place: CSS custom properties, or a commented block.
- **C3 One component per kind:** Drawer shell, Window (dialog/confirm), Listbox, DatePanel, Tip, Toast. Mobile sheets reuse the same inner parts.
- **C4 Keep behaviour that works today**: focus trap and focus return (`ui/Drawer.tsx`), Esc and scrim close, the IME guard (`lib/ime`, where Esc during composition must not close), and Safari button focus.
  - The listbox and date panel add the usual ARIA (`combobox`/`listbox`/`option`, `aria-activedescendant`; the date grid as a grid).
- **C5 No SVG filter leaks.** Applying glass created one filter per mount (the NotePanel/RangeXlsx leak). With glass gone from overlays the leak should disappear; verify it.
- **C6 i18n.** The strings that are hard-coded today (toast close 「关闭」, TaskForm labels and errors) go through the existing 中/日/EN mechanism, as the rest of v2 does.
- **C7 Both shells, one look.** The desktop `html.v2` and mobile `html.m` share the grammar. Mobile light = 表 and dark = 里 (D4); `BadgeWorld` already maps dark→ura.
- **C8 Demo.** The demo build (`npm run build:demo`) runs the same UI and is where the visual checks run.

## 4. Non-goals

- No change to what any overlay contains or does. Fields, actions and data stay as they are, except the additions named in §2: listbox filtering, `＋ 新增`, the date panel's 今天/清空, and `⌘↵`.
- Page layouts, the Dock and the LED board itself are untouched. The Dock keeps its glass.
- No new overlay types (no command palette).

## 5. Anti-goals: these would be a failure even if they technically work

- Any overlay unreadable in any cell of the C1 matrix.
- The "AI look": rounded cards in a grid, plastic gradients, or chips floating in padding. B's whole point is ruled, printed or lit structure.
- LED dot-matrix used for body text or user input: it must stay readable.
- Motion that delays work: an overlay must accept input as soon as it is visible, and the afterglow must never block clicks.
- Losing keyboard paths that work today: Esc, Tab trap, focus return, IME.

## 6. Verification (Tier 3, rule A)

- Unit tests per new component: listbox keyboard and filter, date panel Sunday-first with kinds, confirm focus, toast stacking and timer, and world-token selection without `prefers-color-scheme`.
- **Visual sample (rule A):** screenshot every surface in the inventory across the C1 matrix in the demo build. A reviewer who did not write the code checks each shot against §2 and §5. Write the result to `evidence/step_NN_audit.md` with N = all surfaces × 4 desktop cells, plus the mobile cells.
- Prod check after deploy: the two original triggers (新建案件 in 表, the toast after 关联) on the user's dark-mode Mac.

## 7. Left to the builder

- How to split the work into tasks and in what order. My suggestion: tokens and C1 first (which fixes the triggers on its own), then the primitives, then each surface, then mobile, then motion.
- Implementation of the listbox and date panel: own code or a headless library. If a library, it must be small and recorded in `THIRD_PARTY.md`.
- Exact pixel values beyond those given here, taken from the mockups.
- How the LED pipeline renders inside overlays (canvas sizing, `Led` props).
