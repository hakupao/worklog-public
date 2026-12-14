# 动效系统 v3 第 2b 轮转正设计书（数据刷新余辉 + 跑马灯 + 采集 uptime 条）

本文是 `2026-11-09-motion-design.md`（第 1 轮，下文「R1 §n」）和 `2026-11-12-motion-r2a-design.md`（下文「r2a §n」）的续篇，不取代它们。R1 的令牌、`settle`、意图、`swapIn`、FLIP、L3 涟漪、`reduced()`、`degrade()` 全部沿用。
- 来源：实验室规格 `docs/projects/2026-11-09-motion/lab-round2-spec.md`（下文「规格 §组名」）、用户评估 `evidence/lab2b-verdict.md`。
- 实验室代码：worktree `.claude/worktrees/motion-lab2b`，分支 `motion-lab2b` 7f2fce2a，`git diff 3164987f..7f2fce2a -- web/`（24 个文件，+1191 / −22）。该分支**永不合并**，转正是在新分支上按本文重写，不是 cherry-pick。
- 基线：实验室起点 3164987f 与 main 438e1c03 在 `web/`、`server/` 下没有差异（`git diff --stat 3164987f main -- web/ server/` 输出为空，11/15 实测）。所以下文的 main 行号与实验室起点一致。
- 行号写法：「main `文件:行`」指 main 438e1c03，「lab `文件:行`」指 `git show 7f2fce2a:web/文件`。路径相对 `web/`。

## 1. 已定

2026-11-15，用户逐组选定（`evidence/lab2b-verdict.md`）：

| 组 | 留 | 弃 | 转正后的样子 |
|---|---|---|---|
| RF 数据刷新 | **RF3**（包含 RF1 逐条补间、RF2 变化余辉，再加 里 磷光） | RF0 现状；RF1、RF2 不再作为单独的状态存在 | 轮询 / 重取带来真正变了的数据时：此刻 的两张画布只补间变了的条 / 格；里 新点亮的点先变亮再回到正常亮度；表 变了的字下面一条细线淡出；里 任何 LED 过渡里熄灭的点用琥珀色衰减 |
| MQ 跑马灯 | **MQ3** 所有被截断的行常驻滚动 | MQ0、MQ1 hover、MQ2 选中 / 运行中 | 每一块 `<Led clip>`：文字放不下时去掉「…」，不需要 hover 就一直按 PIDS 节奏滚动，起点错开，15fps |
| HU uptime 条 | **HU1** | HU0；HU2 早在 11/11 删除 | 桌面 此刻 侧栏加一块板：每台机器一行 × 24 个小时格，有采集的亮、缺的暗；新的采集到达时最新一格闪一次 |
| DG 帧时读数 | **不转正** | DG1 帧时记录、DG2 常驻限帧开关 | 见下 |

**DG 跳过**（用户 11/15，verdict 末行、`WIN11-RUNBOOK.md` 的 LAB-2B 节首）：Win11 的帧时那一轮只测性能，用户接受 Win11 弱机卡顿（同 11/12 的结论）。所以：
- DG1（lab `src/motion/perfLog.ts`、`window.__motionPerf`）和 DG2（lab `perfCapped()`）是只在实验室用的工具，**不进 main**。
- 本轮**不写**自动降级阈值，也不加「首次世界切换掉帧 → 自动降一级」（RETROSPECTIVE「关键决策复盘」推迟到第 2 轮的那条，继续推迟）。
- 常驻和频繁的动效（MQ3 跑马灯、余辉、磷光、uptime 闪）一律服从现有的三道闸：`degrade()` 级别（main `src/motion/perf.ts:16`，§3.3 给出每一级关掉什么）、`reduced()`（main `src/motion/tokens.ts:31`）、`prefs.anim` 开关（V2App 把它接进 `reduced()`，main `src/V2App.tsx:81-83`）。规格「已定」1：常驻显示跟「动效」总开关走，不加新开关。
- 15fps 的跑马灯限帧不是 DG2：MQ3 本身就定了 15fps（规格 §MQ），所以它作为跑马灯的固定行为保留（§6.4），不是可开关的测量工具。

带过来的未决项，本文逐条给出处理：

| 未决项 | 处理 |
|---|---|
| RF3 磷光用了 `DUR.base` 260ms，规格写 300ms（lab `src/led/board.ts:121`；verdict RF 行「转正时把磷光对齐 spec 300 ms」） | 新令牌 `DUR.phosphor = 300`（§2） |
| 2000ms 余辉配 `EASE.out`，约 600ms 后就看不出来 | 用户 11/16 定（§13 第 1 条）：`DUR.glow` 2000 配 `EASE.inOut`。曲线只在 `led/glow.ts` 的 `GLOW_EASE` 定义一次 |
| 实验室的速度滑块只放慢了余辉 / 磷光 / 补间，没放慢 roll / morph / 跑马灯 | prod 上不存在这个差别（§3.4）；跑马灯有意不随速度（§3.4） |
| r2 review 的 LOW：余辉判定没有测试（M8–M10）、DG 复位没有测试 | 判定的测试见 §10.1 O1 行；DG 不转正，复位测试随之作废 |
| 跳过标记的边界情况 LOW-1..3（review 原文没存） | 本文从 lab 代码重新推出三种（§4.2 的 S1–S3），每种一条测试 |
| 余辉只能由轮询 / 重取带来的真变化触发，不能由语言、世界、换页、重挂载、首次加载触发（lab 96ed6755 的提交说明） | §4.5 的排除表，每一条对应一个具名测试 |
| 用户自己的写入（含写入后 `onSettled` / `invalidateAll` 重取回来的、服务器重算的视图）不亮（用户 11/16 定） | §4.2「自己的写入」：写入窗口 + `ownRefetch` + `meta.ownEcho` |

## 2. 令牌

继续以 `src/motion/tokens.ts` 为唯一来源。本轮新增三个值，都放进已有的对象里：

```ts
// src/motion/tokens.ts（main :4、:19 两行改）
export const DUR = { tap: 120, quick: 180, base: 260, enter: 220, slow: 420, scene: 900, glow: 2000, phosphor: 300 } as const;
export const LIMIT = { commit: 1000, optimistic: 5000, landed: 1500 } as const;
```

| 令牌 | 值 | 用在哪 | 理由 |
|---|---|---|---|
| `DUR.glow` | 2000 | 里 点的余辉、表 下划线淡出、uptime 最新一格的闪 | 规格 §RF「`DUR.glow`（暂定 2000）」；实验室已用这个名字（lab `src/motion/tokens.ts:4`）；用户 11/16 定 2000 + `EASE.inOut` |
| `DUR.phosphor` | 300 | 里 熄灭点的琥珀衰减 | 规格 §RF3 的 300ms；verdict 要求对齐。不复用 `DUR.base`：260 是「补间」的长度，磷光是另一种东西，以后单独调它不应该牵动所有补间 |
| `LIMIT.landed` | 1500 | 一个真正变了数据的回答到达后，多长时间内板子的换字算「由它引起」；同一个值也是写入窗口的尾巴和 `answerJustSkipped()` 的窗口（§4.2） | 实验室的 `LANDED_MS = 1500`（lab `src/ui/labGlow.ts:13`）是裸字面量。它是「等多久就算了」的窗口，不是动画长度，所以放进 `LIMIT`（r2a §2：`LIMIT` 不随速度缩放），不放进 `DUR` |

- `cssVars()`（main `src/motion/tokens.ts:34-38`）不加这两个时长：它们只在画布和 WAAPI 里用，没有 CSS 读它们。
- `test/motion/tokens.test.ts:40` 要求 `DUR` 里除 `scene` 外每个键在 `v2.css` 和 `m.css` 里各有一个 `--d-*` 变量。这条改成排除 `scene`、`glow`、`phosphor` 三个（实验室只排除了 `glow`，lab `test/motion/tokens.test.ts:40-41`），注释写明「画布 / WAAPI 专用」。
- 同文件 `:29-32` 的 `LIMIT` 用例加 `landed` 1500。
- 扫描清单 `FILES`（main `test/motion/tokens.test.ts:5-9`）加本轮新写计时代码的文件：`src/led/glow.ts`、`src/api/dataChange.ts`、`src/ui/changeMark.ts`（WAAPI 时长）、`src/ui/marquee.ts`、`src/pages/now/tween.ts`、`src/pages/now/Uptime.tsx`。豁免计数保持 11（main `:35`），本轮任何改动都不得加豁免。
- `src/led/board.ts` **不在**扫描范围内（今天就有裸数 460 / 600 / 1600 / 5000，main `:20,97,113-115`）。本轮在 board 里新写的磷光、余辉、`CRAWL` 代码因此不被扫描：这些时长一律写成 `d(DUR.*)` 或读 `CRAWL` / `CRAWL_FRAME_MS` 常量，由 review 逐行核对（计划 Review Focus 8）。不把 board 加进扫描：那会要求先给已有的 4 个裸数加豁免，豁免计数就不再是 11。
- **不是令牌、保留为模块常量的数**（都是距离 / 亮度 / 阅读节奏，不是动画长度）：

| 常量 | 值 | 放在哪 | 为什么不是令牌 |
|---|---|---|---|
| `GLOW_STEPS` | 16 | `led/glow.ts` | 余辉亮度分 16 级，精灵缓存只存 16 种颜色（lab `src/led/board.ts:27-29` 的注释） |
| `GLOW_WHITE` | 0.6 | `led/glow.ts` | 最亮时朝白色混 60%，是亮度，不是时长 |
| `PHOS_COLOR` / `PHOS_ALPHA` | `#ffad3a` / 0.75 | `led/board.ts` | 琥珀色与起始透明度（lab `:29`）。`#ffad3a` 与 board 的默认颜色同值（main `src/led/board.ts:43`） |
| `CRAWL` | `{ dotMs: 55, firstHold: 600, endHold: 1600, restartHold: 5000 }` | `led/board.ts` 导出 | 今天 hover 跑马灯的节奏（main `src/led/board.ts:97,113-115` 的裸数）收成一个常量，表 的墨字滚动也读它。是阅读节奏，不随速度（§3.4） |
| `CRAWL_FRAME_MS` | `1000 / 15` | `led/board.ts` 导出 | 常驻滚动的限帧。实验室放在 `perfLog.ts`（lab `src/motion/perfLog.ts:20`），那个文件不转正，所以搬到 board |
| `MARQUEE_STAGGER` | 600 | `ui/marquee.ts` | 错开起点：`600 × (1 + 序号 % 8)`（lab `src/ui/labMarquee.ts:23,34`）。它就是 `CRAWL.firstHold`，直接引用那个值，不另写 600 |

## 3. 共同规则

### 3.1 什么叫「数据变了」

只有一种触发：react-query 的某个查询收到一次**网络回答**，回答的数据和它上一次的数据不同（结构共享下引用变了），而且这次回答不是「语言重取」或「重新挂载引起的取」的回答。判定集中在 `api/dataChange.ts`（§4.2），所有余辉都问它；补间（RF1）和 uptime 闪（HU1）有各自的判定（§5、§7：覆盖度 / `last_run_at` 变了），并且都要先问判定的 `answerJustSkipped()`，挡住重挂载、语言、自己的写入带回来的回答。

### 3.2 两个世界

| 件 | 里 | 表 |
|---|---|---|
| 余辉 | 新点亮 / 换了颜色的点朝白色提亮，按 `GLOW_EASE` 降回正常（§4.3） | 变了的墨字下一条 1px 细线，`DUR.glow` 内淡出（§4.4） |
| 磷光 | 有（§4.6） | 无（规格 §RF3「只限里」） |
| 补间 | 运行图点的覆盖度渐变；月历格的亮度渐变 | 运行图条的长度逐点伸缩；月历格的底色渐变（§5） |
| 跑马灯 | 板子自己的点阵滚动 | 墨字孪生体用 `scrollLeft` 滚动，同一节奏（§6.3） |
| uptime 板 | 每格 3 × 3 个点 | 每格一个实心块（§7） |

### 3.3 `degrade()` 各级关掉什么

现有含义（main `src/motion/perf.ts:1-4`）：1 = W3 只采一半的点（main `src/world/transitions.ts:159`），2 = 再不做画布幽灵（main `src/chart/useCanvas.ts:65`、`src/motion/langFade.ts:48`），3 = 再不做 FLIP 幽灵（main `src/motion/flip.ts:101`）。本轮按同样「每升一级再关一类」的方式接上：

| 级别 | 磷光 | 余辉（里 点 / 表 线） | uptime 闪 | 画布补间（RF1） | 常驻跑马灯（MQ3） |
|---|---|---|---|---|---|
| 0 | 开 | 开 | 开 | 开 | 开 |
| 1 | **关** | 开 | 开 | 开 | 开 |
| 2 | 关 | 开 | 开 | **关**（直接重画） | **关**（回到今天的「…」截断，不滚） |
| 3 | 关 | **关** | **关** | 关 | 关 |

- 理由：级别 1 是 ≤ 4 核机器的默认（main `src/motion/perf.ts:22-23`）。磷光是唯一会放大到「每一次 LED 过渡」的负载：切语言、换页时整页几十块板同时 roll / morph，每块都要多算一次熄灭点（lab `src/led/board.ts:111-123` 的 `dotsOf` 两次），所以最先关。级别 2 已经是「画布不做额外的绘制」，画布补间同属一类；常驻跑马灯是剩下唯一一直在跑的循环。级别 3 是最省的一级，本轮的东西全关，等于今天的行为。
- 余辉和 uptime 闪留到级别 3 才关：它们每 5 分钟最多一次，每次 2s，负载很小，却是「哪里变了」的唯一提示。
- 每次需要判断时现读 `degrade()`（不缓存），和现有调用方一致。`?degrade=` 的覆盖本来就要刷新页面才完全生效。
- **Win11 跑在级别 0**：`navigator.hardwareConcurrency` 为 12、没设 `wl-degrade`（`evidence/win11/m6_results.md:4-5`、`n1_results.md:4`）。所以上表只影响 ≤ 4 核的机器和手动 `?degrade=` 的情况；Win11 上会看到全部效果，卡顿按用户 11/15 的决定接受。

### 3.4 `reduced()`、`prefs.anim`、`prefs.speed`

- **`reduced()` 为真**（系统减少动效或「动效：关」）：本轮所有东西都不启动，直接切到终态：没有余辉、下划线、磷光、补间、uptime 闪；被截断的行保持「…」，不滚。
- **中途关掉**：画布上的东西每帧都问 `reduced()`，下一帧就结束（余辉 / 磷光，lab `src/led/board.ts:182-183`；补间画到终态，lab `src/pages/now/labTween.ts:59`；uptime 闪，lab `src/pages/now/LabUptime.tsx:72`）。跑马灯在 V2App 的 `prefs.anim` effect（main `src/V2App.tsx:84-88`）里调 `marqueeResync()`，系统设置的变化由 `ui/marquee.ts` 自己监听 `matchMedia("(prefers-reduced-motion: reduce)")` 的 `change`；重新判定后恢复截断、`scrollLeft` 归 0。**接受**：表 的下划线是 WAAPI，已经开始的那一条（≤ `DUR.glow`）跑完，不中途取消；这和今天其余进行中的 WAAPI 一样（R1 §10 只规定「开始时判断」）。
- **`prefs.speed`**：实验室里「速度只放慢了余辉 / 磷光 / 补间」是实验室面板自己造成的：它只覆盖了 `setSpeedSource`（lab `demo/lab/panel.ts:79-83`），没有改 `motion.speed`。prod 上 V2App 把 `d()` 接到 `motion.speed`（main `src/V2App.tsx:58`），板子的 roll / morph 也按 `motion.speed` 走（main `src/led/board.ts:107`），两者是同一个值（main `src/V2App.tsx:79`、`src/led/motion.ts:14`）。所以转正后：
  - 余辉、下划线、磷光、补间、uptime 闪：一律 `d(DUR.*)`，随速度放慢。
  - roll / morph：今天已经随速度，不变。
  - **跑马灯不随速度**：它是阅读节奏（每 55ms 走一个点），今天的 hover 跑马灯本来就不随速度（main `src/led/board.ts:114`）。速度设置的含义是「过渡放慢」，不是「文字滚得更慢」。`CRAWL` 因此不经过 `d()`。

### 3.5 桌面专用，手机一律没有

本轮的四件全部是桌面的：
- 余辉、磷光、跑马灯都在 LED 板 / `<Led>` 里；手机没有 LED（`test/m/no-led.test.ts:18-20`：`src/m` 下不得 import `ui/Led` / `ui/LedLines`）。
- 补间和 uptime 板在 `pages/now/*`，是桌面页面；手机外壳的模块图不得到达 `led|world|ink|styles` 和 `pages/*Page.tsx`（`test/m/boundary.test.ts:37`）。
- 手机 此刻 已经静态显示每台机器的 24 格（main `src/m/pages/Now.tsx:38,62`，数据来自同一个 `useMachineRuns`，main `src/api/queries.ts:154-157`），不需要 HU1。
- 唯一被两个外壳共用的接线是 `useApiLang` 里加的一行 `markLanguageRefetch(qc, notPrefs)`（§4.2）。`api/dataChange.ts` 只 import `@tanstack/react-query` 的类型和 `motion/tokens`（`notPrefs` 由调用方传入，不反向 import `useApiLang`，避免循环），不碰 `led|world|ink|styles`。`api/client.ts` 为写入窗口调它的 `writeBegan` / `writeEnded`（§4.2），手机也会走到这两个函数，但手机不 watch，它们只改两个计数，什么都不判定，所以 `boundary.test.ts` 照样通过；手机外壳从不调 `watchDataChanges`，这一行在手机上什么也不做。

不为手机做的理由：手机设计 D6 是「没有 LED」，余辉 / 磷光 / 跑马灯都是点阵的质感；uptime 手机已有。

## 4. RF2 + RF3：数据判定、余辉、磷光（O1）

### 4.1 余辉出现在哪里

余辉挂在 `<Led>` 上，所以任何一块桌面 LED 板的文字因为新数据变了都会亮，不限 此刻。会轮询的桌面页（`refetchInterval: REFRESH_MS` = 5 分钟，main `src/pages/now/useNowData.ts:10`）：

| 页 | 轮询的查询（main） |
|---|---|
| 此刻 | `src/pages/now/useNowData.ts:39-45`（machines、本周 / 上周时间线、tasks、plan-items、day-plan、report-downloads）；月工时 `useMonthHours`（`src/pages/now/useMonthHours.ts:27-29`）读 `useStatsSessions`，后者轮询（`src/pages/stats/useStatsSessions.ts:26`，`/api/stats/sessions`）；`useMachineRuns`（HU1，`src/api/queries.ts:156`） |
| 案件 | `src/pages/tasks/useTasksData.ts:25` |
| 计划 | `src/pages/plan/usePlanData.ts:33,44` |
| 时间线 | `src/pages/timeline/useTimelineData.ts:25` |
| 週報 | `src/pages/report/useReportData.ts:60` |
| 统计 | `src/pages/stats/useStatsData.ts:35-36`、`src/pages/stats/useStatsSessions.ts:26` |
| 週報（编排页） | `src/pages/report/compose/useCompose.ts:26` 在翻译 / 生成时轮询（3s / 20s，`:14,18`）：这是用户自己触发的生成任务的结果，按 §4.2 用 `meta: { ownEcho: true }` 排除，不亮 |
| 週報（下载后） | `src/pages/ReportPage.tsx:132-141` 点下载后重读下载列表：用户自己的动作引起，按 §4.2 用 `ownRefetch` 包住，不亮 |

另外 react-query 默认在窗口重新获得焦点时重取（`createQueryClient` 没有关掉 `refetchOnWindowFocus`，main `src/api/queries.ts:141-148`）：回到标签页时带来的真变化也算「数据变了」，会亮。这和实验室一致（lab 的判定只看回答，不看是谁发起的）。

范围不限 此刻（用户 11/16 定，§13 第 2 条）。**预计频率**：数据只在采集之后才变；Mac 的采集是 15 分钟一档（记忆「Harvest tiered schedule」），每页 5 分钟轮询一次，所以有会话在跑时每页每小时大约亮 4 次（每次 2s，亮的是变了的那几块板）；统计页 `<Led>` 最多，一次亮的板子也最多。没有会话在跑时基本不亮。

### 4.2 数据变化判定 `api/dataChange.ts`

由 lab `src/ui/labGlow.ts:13-43` 改写。不再有 `labHooks`（lab `src/motion/lab.ts:28`、`src/App.tsx:99`），QueryClient 由 V2App 交给它：

```ts
// src/api/dataChange.ts（只 import @tanstack/react-query 的类型、../motion/tokens）
export function watchDataChanges(qc: QueryClient): () => void;   // V2App 的 layout effect 调，返回退订
export function markLanguageRefetch(qc: QueryClient, refetched: (q: Query) => boolean): void;   // useApiLang 在 invalidate 之前调，传 notPrefs；没在 watch 时什么都不做
export function writeBegan(): void;                              // api/client 的每个非 GET 请求发出前调
export function writeEnded(): void;                              // 同一请求结束（成功或失败）后调
export function ownRefetch<T>(run: () => T): T;                  // 用户动作引起、但不在写入窗口里的延迟重取（§4.2「自己的写入」）
export function dataJustChanged(): boolean;                      // 最近 LIMIT.landed 内有一个真变化的网络回答
export function answerJustSkipped(): boolean;                    // 最近 LIMIT.landed 内有一个带标记的回答被跳过（O2 / O4 用，MAJOR 5）
export function __resetDataChangeForTests(): void;
```

- **接线**：
  - V2App：在 main `src/V2App.tsx:71-75` 那个拿到 `qc` 的 layout effect 旁边加 `useLayoutEffect(() => watchDataChanges(qc), [qc])`。只有桌面外壳 watch。
  - useApiLang：在 main `src/api/useApiLang.ts:20-21` 的 `cancelQueries(...).then(() => {` 里、`invalidateQueries` **之前**调 `markLanguageRefetch(qc, notPrefs)`（`notPrefs` 定义在 main `src/api/useApiLang.ts:8`）。放在 cancel 之后：cancel 会把被取消的取回退（不是 `success`），先 cancel 再标记，标记只落在接下来真正发出的语言重取上。实验室放在 cancel 之前（lab `src/api/useApiLang.ts:21`）。
  - api/client：`request()`（main `src/api/client.ts:37`）在 `method !== "GET"` 时，发出前 `writeBegan()`、`finally` 里 `writeEnded()`。
  - 测试复位：`test/setup.ts` 的 `afterEach`（main `test/setup.ts:25`）按 N6 的写法懒加载并用 `in` 判断（main `test/setup.ts:42-56`）：`const dc = await import("../src/api/dataChange"); if ("__resetDataChangeForTests" in dc) dc.__resetDataChangeForTests();`。复位 = 退订 + 清时间戳 + 清标记 + 写入计数归 0。
- **基线**：`watch` 开始时把缓存里每个查询当前的数据记为「上一次」（lab `:22`）。
- **每个查询的 `updated` / `success` 事件**：
  - `action.manual === true`（`setQueryData` 写入，query-core `src/query.ts:314-323`）：只更新「上一次」，**不算变化，也不消费标记**。见下 S2。
  - 否则（网络回答）：先更新「上一次」；有标记 → 消费它、记下「刚跳过」的时刻（`answerJustSkipped()` 读它），不算变化；`q.meta?.ownEcho === true` → 不算变化；无标记、且有「上一次」、且上一次不是 `undefined`、且引用不同 → 记下时刻（lab `:28-32`）。
  - 首次回答（没有「上一次」）永远不算变化。
- **标记只被非 manual 的 `success` 消费**，`error` 和取消都不消费（三种标记一样）。理由（critic r1 MAJOR 3）：语言重取失败后，这个查询下一次成功的回答必然是新语言的第一份回答，和「上一次」（旧语言）不同；而数据板在语言波里已经把 `last.lang` 记成新语言（main `src/ui/Led.tsx:125`），换字时 `trig === "data" && prev.lang === lang`。如果 `error` 消费了标记，一次失败的语言切换会让下一次轮询时这个查询喂的所有板子都亮。实验室「标记留到下一次成功」（lab `:31`）在这一点上是对的。
  - **`write` 标记同样留到下一次成功**（critic r2 MINOR 2；lead 倾向让 `error` 消费 `write` 标记，但这会把 r1 MAJOR 3 的问题原样带回写入这边，所以不采用）：写入后的重取失败时，「上一次」仍是写入前的数据；如果 `error` 消费了标记，下一次成功的轮询回答里包含用户自己的写入结果，与「上一次」不同，被当成真变化 → 用户自己的写入在最长 5 分钟后亮一次，正是用户 11/16 要排除的情况。保留标记的代价（接受）：这次成功回答里若同时有别的真变化，也被跳过、少亮一次；它只在「写入后的 GET 重取恰好失败」时发生。测试：`a write mark survives a failed refetch: the next answer is not a change (accepted)`。
- **`dataJustChanged()`** = 距最近一次真变化不到 `LIMIT.landed`；**`answerJustSkipped()`** = 距最近一次带标记的回答被跳过不到 `LIMIT.landed`。

**跳过标记**：实验室用一个 `WeakSet` 记「这个查询的下一次回答不算变化」（lab `:16`），在两处放：语言重取（给缓存里**所有**查询放，lab `:23`）、观察者数从 0 变 1（lab `:27`）。转正后有三种标记：`lang`、`mount`、`write`。从 lab 代码重新推出的三种边界情况和转正的规则：

| # | 实验室的问题（lab 行） | 后果 | 转正规则 | 测试 |
|---|---|---|---|---|
| S1 | **给不会重取的查询放标记**：给 `getAll()` 的每个查询都放（lab `:23`），而 `invalidateQueries` 默认只重取 active 的查询，inactive / disabled 的查询拿到标记却没有取 | 这个查询之后被观察、取回的第一份回答被跳过本来没问题（那是重挂载的回答），但 disabled 的查询会一直带着标记，等它被启用后的第一次真变化被吞掉 | 语言标记只放给 `refetched(q) && q.isActive()` 的查询（query-core `src/query.ts:386`，与 invalidate 实际重取的集合一致）。**失败的语言重取保留标记**（见上「标记只被非 manual 的 `success` 消费」） | 「`a failed language refetch keeps its mark: the next answer (in the new language) is not a change`」；「`an inactive / disabled query gets no language mark`」 |
| S2 | **标记被不对的回答消费**：`setQueryData` 也会发 `success`（`manual: true`），实验室不区分（lab `:28`）。语言重取进行中，一次计划写入成功后的写透（`onSuccess` 里的 `setQueriesData` / `setQueryData`，main `src/api/queries.ts:921-924`；计划写入不是乐观的，`:911` 的注释）发出 manual 的 success，消费了标记 | 随后到达的语言重取回答被当成真变化 → 切语言也亮；另外，manual 写入本身会把时间戳记下（prefs 的 PUT 也是 `setQueryData`，main `src/prefs/usePrefs.ts:43,49`）→ 改设置后 1.5s 内换字的板子会亮 | manual 的 success 只更新「上一次」，不消费标记、不记时刻 | 「`a manual setQueryData (optimistic or write-through) is not a change`」；「`a manual write during the language refetch does not use up its mark`」；「`a prefs setQueryData is not a change`」 |
| S3 | **重挂载标记只在观察者数 = 1 时放**（lab `:27`）：同一个查询还被别的组件观察着时（例如此刻 和 计划 共用 `keys.timeline(week,false)`，main `src/pages/now/useNowData.ts:40` 与 `src/pages/plan/usePlanData.ts:33`），新观察者挂上同样会触发一次取（默认 `staleTime` 0，`refetchOnMount`），却没有标记；反过来，观察者挂上后没有发出取（`enabled: false`），标记一直留着 | 前者：换页回来时新页面的取回答被当成真变化（若换页窗口已过，`pageChanging()` 挡不住）→ 换页也亮；后者吞掉之后的真变化 | 每个 `observerAdded` 都判断：挂上时这个查询**不在取**，而一个微任务之后**在取**（观察者在 `addObserver` 之后同步发出取，query-core `src/queryObserver.ts:110-115`）→ 给这次取放 `mount` 标记；挂上时已经在取（别人发起的轮询）或之后没有取 → 不放 | 「`a second observer whose mount fetches: that answer is not a change`」；「`an observer added while a poll is in flight: that poll's new data is a change`」；「`an observer added with no fetch (enabled: false) leaves no mark`」 |

**取消不消费标记**：`cancelQueries` 默认 `revert: true`，取消时只 `setState` 回退（query-core `src/query.ts:731-737`），invalidate 的重取是静默取消、接到新的取上（`:779-782`），两者都不发 `success`。所以「语言重取进行中又切了一次语言」时，标记留着，由第二次语言重取的回答消费。本应用没有 `revert: false` 的取消（`grep -rn "revert: false" web/src` 为空）。测试：`a language refetch cancelled by a second switch keeps its mark for the second answer`。

**自己的写入不亮**（用户 11/16 定，critic r1 MAJOR 4）。写入合约的 `onSettled` 会 invalidate `timeline / tasks / task / task-totals / unlinked / dashboard`（main `src/api/queries.ts:4-25` 的合约说明第 5 条），这些是服务器算出来的视图，关联一次会话、改一次案件，它们的回答都会变。计划写入在写透后 invalidate `plan-items / day-plan`（`:911-930`）。另外有几处写入不经过 `useMutation`：prefs（`src/prefs/usePrefs.ts:52`）、週報单元格（`src/pages/report/write.ts:45,65,87`）。判定用三样东西排除它们：

1. **写入窗口**：从任一非 GET 请求发出（`writeBegan`），或任一 mutation 处于 pending（`qc.getMutationCache()` 订阅，`qc.isMutating() > 0`），到最后一个结束后 `LIMIT.landed` 为止，窗口是开的。
   - 窗口开着时，一个查询发出取（`updated` 的 `action.type === "fetch"`）→ 给它放 `write` 标记。mutation 的 `onSettled`（以及其中的 invalidate）在 mutation 的 `success` 派发之前运行（query-core `src/mutation.ts:374-382`），所以 `onSettled` 里发出的重取都在窗口里。
   - 窗口打开的那一刻，以及窗口开着时每个事件到来时，已经**在取**的查询也放 `write` 标记：invalidate 在一个轮询正在取时是静默取消、接到新的取上（query-core `src/query.ts:779-782`），**可能派发、也可能不派发** `fetch`。（O1 review D7 更正：5.103.2 会派发：invalidate 默认 `cancelRefetch: true`，有数据时静默取消旧的取、另发一个新的取（`query.ts:601-603`）；`:718-722` 在 `fetchStatus === 'idle'` 或 `fetchMeta !== fetchOptions.meta` 时派发，而 `fetch` 的 reducer 把 `fetchMeta` 存成 `action.meta ?? null`（`:847`），`null !== undefined`，所以照样派发。`cancelRefetch: false` 的 invalidate 接到进行中的取上（`:604-608`），不派发；以后的版本也可能不派发。）窗口打开时的扫描两种情况都覆盖，只看 `fetch` 事件不够。
   - 代价（接受）：与写入同时进行的、别的查询的轮询回答也被跳过。轮询 5 分钟一次，写入是偶发的，重叠很少；被跳过的变化在下一次轮询时也不会再亮（「上一次」已更新），屏幕上只是少亮一次。测试钉住这个接受。
   - 代价（接受，critic r2 MINOR 3）：**长时间的写入让窗口一直开着**。编排页的生成（`POST …/compose/generate`）、改写文字后的重翻译 PUT、润色这类请求可能持续几十秒，这段时间里所有页面的所有变化都不亮（窗口是全局的）。不为它们单独开例外：这些操作期间用户在看的就是自己操作的结果，少几次余辉不影响判断；窗口在请求结束后 `LIMIT.landed` 关闭，之后的轮询照常亮。
2. **`ownRefetch(run)`**：用户动作引起、但不在写入窗口里的重取，调用方用它包住 invalidate 或 `refetch()`：`run` 期间以及之后 `LIMIT.landed` 内窗口是开的（`refetch()` 与 invalidate 一样在调用时同步派发 `fetch`，所以这次取一定落在窗口里）。调用处（main，全部列出，两条 grep：`grep -rn "invalidateQueries" web/src | grep -v "src/m/\|src/api/queries.ts\|useApiLang"`，以及 `grep -rnE "\.refetch\(\)|refetch[A-Za-z]*: \(\) =>" web/src | grep -v src/m/` 加 `useCallback` 包出来的 `refetch`）：

   | 调用处 | 是什么 | 处理 |
   |---|---|---|
   | `src/ui/PolishMark.tsx:38` | 润色写入后 5 / 15 / 30 / 60s 的重取（`:13`） | `ownRefetch` |
   | `src/pages/report/Digests.tsx:57` | 重新生成摘要后 40s 的重取（`:17`） | `ownRefetch` |
   | `src/pages/ReportPage.tsx:140` | 点下载后重读下载列表（`:132-141`） | `ownRefetch` |
   | `src/pages/report/compose/useCompose.ts:58,85,94` | 编排页换语言 / 生成后 / 「重新载入」 | `ownRefetch` |
   | `src/pages/report/write.ts:45,65,87` | 週報单元格写入后的 invalidate | 已在写入窗口内（非 GET 请求刚结束） |
   | `src/prefs/usePrefs.ts:52` | prefs PUT 失败后的重读 | 已在写入窗口内 |
   | `src/pages/tasks/TaskDrawer.tsx:71` | 抽屉加载失败的「重试」 | `ownRefetch(() => q.refetch())` |
   | `src/pages/plan/ItemDrawer.tsx:50` | 抽屉加载失败的「重试」 | `ownRefetch` |
   | `src/pages/plan/Timetable.tsx:94` | 「已关闭」区的「重试」 | `ownRefetch` |
   | `src/pages/tasks/useTasksData.ts:42` | 页面暴露的 `refetch`（`TasksPage.tsx:55` 的重试键） | 在 hook 的定义处包一次 |
   | `src/pages/timeline/useTimelineData.ts:37,40` | `refetchUnlinked`、`refetch`（`TimelinePage.tsx:75`） | 在定义处包 |
   | `src/pages/plan/usePlanData.ts:65-66` | `refetchDay`、`refetchItems`（`PlanPage.tsx:72,75,111`） | 在定义处包 |
   | `src/pages/report/useReportData.ts:81-83` | `refetch`、`refetchTimeline`（`DaysView.tsx:41`）、`refetchDownloads`（`ReportPage.tsx:103,284`） | 在定义处包 |
   | `src/pages/stats/useStatsData.ts:38-39`、`src/pages/stats/useStatsSessions.ts:29` | `refetch`（`StatsPage.tsx:80,84,229`）、`refetchReviews`（`ReviewSec.tsx:78`） | 在定义处包 |
   | `src/pages/report/RangeXlsx.tsx:106` | 挂载时上次失败就自动重取 | `ownRefetch`（用户打开了这个面板） |
   | `src/api/useApiLang.ts:21,27` | 语言重取 / 外壳卸载 | `lang` 标记；卸载时不再 watch |

3. **`meta: { ownEcho: true }`**：只因用户自己的操作而变的查询，它的回答永远不算变化。只有一处：编排页的查询（main `src/pages/report/compose/useCompose.ts:26`），它在翻译 / 生成时按 3s / 20s 轮询（`:14,18`），每次变化都是用户发起的生成任务的进度。

测试（`test/api/dataChange.test.ts`）：`a mutation's onSettled invalidation answers are not a change (task-totals recomputed by the server)`；`a non-GET request outside useMutation (a report cell write): the refetch right after is not a change`；`a poll already in flight when a mutation settles is marked too (accepted: that poll's change is not shown)`；`a poll that starts after the write window closed, with new data, is a change`；`ownRefetch: a delayed invalidate's answer is not a change`；`a query with meta.ownEcho never counts`。

**时间窗是全局的**（`LIMIT.landed` 内任何一块板换字都算）：判定不知道哪块板读哪个查询。所以「真变化的回答到达后 1.5s 内，另一块板因为整分钟重绘换了字」也会亮；反过来，一块板的像素字体加载超过 1.5s，它的换字不亮。接受：轮询 5 分钟一次，与整分钟重绘重叠的概率小；字体在稳态下都已到位。测试钉住「没有任何回答时整分钟重绘不亮」。`answerJustSkipped()` 同样是全局的：一个被跳过的回答会让同一 1.5s 内的补间 / uptime 闪也不做（§5.2、§7），接受。

### 4.3 里：点的余辉（`led/board.ts`、`led/glow.ts`）

- **新文件 `led/glow.ts`**（纯函数，board 和 uptime 板共用）：
  ```ts
  export const GLOW_STEPS = 16, GLOW_WHITE = 0.6;
  export const GLOW_EASE = EASE.inOut;                  // 用户 11/16 定（§13 第 1 条）
  export function glowLevel(elapsedMs: number, totalMs: number): number;   // 1 → 0，分 GLOW_STEPS 级；elapsed ≥ total 时 0
  export function brighten(hex: string, k: number): string;                // 朝白色混 GLOW_WHITE·k，按 (hex,k) 缓存；非 #rrggbb 原样返回
  ```
  `glowLevel` = `ceil((1 − bezier(GLOW_EASE)(u)) × 16) / 16`（lab `src/led/board.ts:126-131`），`brighten` 搬 lab `:31-39`。`bezier(css)` 放进 `led/ease.ts`（lab `src/led/ease.ts:4-14`）。
- **`SetOpts.fresh?: boolean`**（lab `src/led/board.ts:21` 叫 `glow`）：只有调用方确定是新数据时传 `true`。改名的理由：`BoardOpts.glow` / `Board.glow` 已经是另一个意思（点的光晕倍数，数值，main `src/led/board.ts:12,28,44`），同名不同义；`fresh` 与 `<Led>` 里的变量同名。
- **差异**：`set()` 里、`reduced()` 为假且 `degrade() < 3` 时，比较旧 / 新两帧的点（`dotsOf(prev)`、`dotsOf(cur)`），「新点亮或换了颜色」的格子（`y·nx + x`）记为余辉格（lab `:111-118`）。没有旧帧（首次）不算。
- **绘制**：余辉格的点用 `brighten(c, glowLevel(now − t0, d(DUR.glow)))` 画；按静止时（未滚动）的格子判定，所以跑马灯滚动时不会错位到别的行（lab `:243-248` 的注释）。不加光晕、不放大（10/13 的否决），只改点本身的颜色。
- **结束**：`frame()` 开头判断：`reduced()` 或时间到 → 清掉余辉格（lab `:182`）；还在余辉期就让循环继续（lab `:204`、`:107` 的 `kick` 条件）。结束后循环停下（`isLive` 为 false）。
- 屏幕上看到的：轮询后某个数字 roll 成新值，新值里新亮的点先明显发白，约 0.5s 后开始变暗，1s 时提亮量剩一半，约 1.4s 后基本回到正常琥珀，2s 时完全正常；没有变的点不发白。

### 4.4 表：变了的字下面一条细线

- `ui/Led.tsx` 在 表 的路径（main `src/ui/Led.tsx:156`）里、判定为新数据时调 `markChange(ink)`（新文件 `ui/changeMark.ts`，由 lab `src/ui/labGlow.ts:46-62` 改写）。
- `markChange(ink)`：`reduced()` 或 `degrade() ≥ 3` 或没有 `animate` → 返回。否则给墨字加 class `chg`，`ink.animate([{ textDecorationColor: 当前文字色 }, { textDecorationColor: "transparent" }], { duration: d(DUR.glow), easing: GLOW_EASE })`；动画结束（或被取消）且墨字上没有别的在跑的动画时去掉 `chg`。
- CSS 进 `v2.css`（不再运行时插 `<style>`，lab `:51-57`）：
  ```css
  html.v2 .ink.chg{text-decoration-line:underline;text-decoration-thickness:1px;text-underline-offset:3px}
  html.v2 .ink.chg .iw,html.v2 .ink.chg .ch{text-decoration:inherit}
  ```
  第二条：墨字换字滑动时把文字包进 `.iw` / `.ch` 的 inline-block，父元素的装饰线到不了里面（lab `:46-47` 的注释）。`.chg` 在 main 上没有被用过（`grep -rn "\.chg\b" web/src` 为空）。
- 屏幕上看到的：轮询后变了的那段字下方出现一条与文字同色的 1px 线，约 2s 内淡到透明，然后消失。

### 4.5 `<Led>` 的判定与排除

`ui/Led.tsx` 的 paint 判定（main `src/ui/Led.tsx:123-125`，lab `src/ui/Led.tsx:131-135`）加：

```ts
const fresh = trig === "data" && prev!.lang === lang && dataJustChanged()
  && !activeIntent() && !pageChanging() && !isOpening();
```

然后 里 的数据路径（main `:169`）传 `fresh`（`SetOpts.fresh`）；表 的路径（main `:156`）在 `fresh && world === "omote"` 时 `markChange(ink)`。`prev!.world === world` 不必再写：`trig === "data"` 已经说明世界没变（main `:124` 的判定顺序）。

| 不能亮的情况 | 挡住它的条件 | 测试名（`test/ui/led-glow.test.tsx`） |
|---|---|---|
| 首次加载 | `trig === "load"`（没有 `prev`）；以及判定里首次回答不算变化 | `first paint never glows, even right after a changed answer` |
| 换语言（ui 板） | `trig === "lang"` | `a language switch never glows (ui board)` |
| 换语言（数据板：同一 key 的文字由语言重取换掉） | `prev.lang !== lang`；语言重取的回答带标记 | `a data board's text replaced by the language refetch never glows` |
| 换世界 | `trig === "world"` | `a world switch never glows` |
| 换页 | `pageChanging()`；新页面查询的取带重挂载标记（S3） | `a page switch never glows: inside the slide, nor the remounted page's late answer` |
| 重挂载（板子被重建 / 组件重挂载） | 新板子 `trig === "load"`；为新 tier 重建、文字没变的板子走 main `:134` 的 `!trig` 分支 | `a remounted board never glows` |
| 页内换内容意图、应用开场 | `activeIntent()`、`isOpening()` | `an in-page swap intent or the app opening never glows` |
| 整分钟重绘（没有任何回答） | `dataJustChanged()` 为假 | `a minute repaint with no answer never glows` |
| 乐观写入、改偏好 | manual success 不记时刻（S2） | `an optimistic write or a prefs write never glows` |
| 自己的写入之后服务器重算的视图（task-totals 等） | 写入窗口的 `write` 标记 | `a board fed by task-totals does not glow after the user links a session` |
| 应该亮 | — | `a poll answer that changed data glows: 里 set gets fresh:true, 表 ink gets .chg` |

- **接受（O1 review D2 / LOW-6）：首个数据可能亮。** 一块板挂载时显示占位「--」，它的查询第一次回答到达时（首次回答本身不算变化），如果 `LIMIT.landed` 内另一个查询刚有一个没带标记的真变化，这次换字 `trig === "data"`、`dataJustChanged()` 为真，会亮（review 在 `led-glow.test.tsx` 里临时加两条用例复现了，表 `.chg`、里 `fresh` 都出现）。冷启动由 `isOpening()` 挡住；换页由 `pageChanging()` 与缓存查询的 `mount` 标记挡住。剩下的只有「换页结束之后，没缓存的查询的首个回答恰好落在别的查询真变化后 1.5s 内」，与 §4.2 已接受的「全局时间窗」同一类巧合。两种修法都不采用：给 `fresh` 加 `&& !answerJustSkipped()` 会让挂载 / 语言 / 自己的写入之后 1.5s 内的任何真变化也不亮（review 实测 6 条已有用例变红）；「板子的第一个数据绘制永远不亮」无法与「挂载后第一次真变化」区分（`<Led>` 不知道「--」是占位）。
- **查明（O1 review 未决问题，O2 在 jsdom 里没有复现；review 写的浏览器复现没有跑）：重排不会提前结束余辉。** review 担心 ResizeObserver 的 `relayout`（`ui/Led.tsx` 的 `b.resize(); b.set(…, { animate: false })`）在 `fit` 板变宽后一帧就把余辉清掉。`test/ui/led-relayout-glow.test.tsx` 照 review 的复现做了（`fit` 板 "9" → "10"，画布变宽，父元素的观察者再报一次新尺寸）：余辉跑满 `d(DUR.glow)`。原因有二：`Board.set` 对签名（段 + 字形 + 颜色）不变的 set 直接返回，到不了 `diffDots`；`fit` 板的宽度是绘制时自己写进 style 的，重排时 `resize()` 量到的是同一个宽度，`nx` 不变，余辉格保留。去掉 `set` 的签名判断，这条用例变红。限制：用例里画布固定在 `left: 0`；`lattice()` 按 `rect.left` 对齐格点，绘制与重排之间画布若平移了奇数个像素，`nx` 可能差 1，那就走 D6a 的路径（余辉被清），jsdom 用例没有覆盖。仍会结束余辉的只有两种，都是画面真的变了，接受：格点数变了（D6a）；`clip` 板的父元素变窄、重新截断出不同的段（等于 `a plain set mid-glow ends the glow`）。

### 4.6 里：磷光（RF3）

- `set()` 里、本次是有动画的过渡（`animate` 为真）、`<html data-world>` 不是 `omote`、`reduced()` 为假、`degrade() === 0` 时：旧帧里亮、新帧里不亮的点记为磷光点（lab `src/led/board.ts:119-122`）。与余辉共用一次 `dotsOf(prev)` / `dotsOf(cur)`，不各算一次（实验室在 `drawFx` 里还会再算，lab `:291-293` 的 `pd` 缓存；转正时让差异计算与 `pd` 共用同一对 `A` / `B`）。
- 绘制：每帧先画磷光点（在新画面之下），颜色 `PHOS_COLOR`，透明度 `PHOS_ALPHA × (1 − bezier(EASE.out)(u))`，`u = (now − t0) / d(DUR.phosphor)`（lab `:133-139`、`:234`、`:290`）。`u ≥ 1` 或 `reduced()` 时清掉。
- 适用于**所有** 里 的有动画过渡：数据 roll、语言 morph、开场 flicker、行入场 roll（规格 §RF3「全局的质感变化」）。`animate: false` 的 set（世界切换、`still`、离屏、表）没有。
- 屏幕上看到的：里 任何一次换字，消失的点不是瞬间熄灭，而是留下一层琥珀色的残影，300ms 内淡掉，新字从它上面出来。

### 4.7 离开实验室的形态

| 实验室 | 转正 |
|---|---|
| `lab.rf >= 2` / `>= 3` 门（lab `src/led/board.ts:105,119`；`src/ui/Led.tsx:134`） | 无门；只剩 `reduced()` / `degrade()` |
| `labHooks.qc`（lab `src/App.tsx:99`）、`labHooks.langRefetch`（lab `src/api/useApiLang.ts:21`） | `watchDataChanges(qc)`（V2App）、`markLanguageRefetch(qc)`（useApiLang） |
| `onLab` 订阅开 / 停监听（lab `src/ui/labGlow.ts:36-37`） | V2App 挂载即 watch，卸载即退订 |
| `labDiff` / `glowLevel` / `drawPhos` / `brighten` 写在 board 里 | 差异与磷光留在 board（改名 `diffDots`、`drawPhosphor`）；`brighten` / `glowLevel` 进 `led/glow.ts` |
| `perfSpan("glow")`、`perfCapped() && glowCells` 限帧（lab `:118`、`:185`） | 删除（DG 不转正）；余辉按正常帧率画 |
| `SetOpts.glow` | `SetOpts.fresh`（避开 `BoardOpts.glow`） |
| `labUnderline` 运行时插 `<style>`、class `lab-ul` | `ui/changeMark.ts` `markChange`，CSS 进 `v2.css`，class `chg` |
| 实验室余辉 `EASE.out`、磷光 `DUR.base` | `GLOW_EASE = EASE.inOut`、`DUR.phosphor` |

## 5. RF1：此刻 画布的逐条补间（O2）

### 5.1 范围

规格 §RF1 只写了 此刻 的画布图（RunChart、TimeStrip），实验室也只做了这两处。按 RETROSPECTIVE「所有 X 都要……先 grep 出全部 X」，下面是全部桌面画布（`grep -rln "<canvas" web/src | grep -v src/m/`，23 个文件）逐个给出处理：

| 画布（main） | 读轮询数据吗 | 补间 | 理由 |
|---|---|---|---|
| `pages/now/RunChart.tsx:60-66,92` 运行图 | 是（时间线、machines） | **做**（里、表） | 规格 §RF1 |
| `pages/now/TimeStrip.tsx:90-94,126` 月历（里 画布）+ `:107-121` 表 的 `.day` 格 | 是（月工时） | **做**（里 画布、表 DOM 格底色） | 规格 §RF1 |
| `pages/now/Uptime.tsx`（新，O4） | 是 | 不做补间，只有最新一格的闪（§7） | 规格 §HU1 |
| `pages/now/ScenePlate.tsx:190-191` 场景板 | 否（只按时间和是否有提醒换场景） | 不做 | 不是数据图 |
| `ui/Led.tsx:205` LED 板 | 是 | 不做补间；余辉与磷光（§4） | 板子有自己的 roll |
| `pages/timeline/WeekChart.tsx:56,125`、`pages/tasks/DayStrip.tsx:17`、`pages/plan/Judge.tsx:64`、`pages/report/DayBar.tsx:14`、`pages/stats/RhythmCol.tsx:117,148`、`pages/stats/ListBar.tsx:21`、`pages/stats/views/*`（13 个文件，16 块画布） | 其页面轮询（§4.1；逐个画布的数据来源未逐一核对） | **不做** | 超出用户在实验室里看到并选中的范围（verdict 只在 此刻 看过 RF1）；这些画布轮询时照今天的方式直接重画，没有意图时不出幽灵（main `src/chart/useCanvas.ts:63-66`）。要做是新的一轮实验 |
| 统计页 ECharts（`pages/stats/EChart.tsx`） | 是 | 不改 | 系列本来就有 ECharts 自己的补间（规格 §DL 现状） |

### 5.2 运行图

- 新文件 `pages/now/tween.ts`，由 lab `src/pages/now/labTween.ts` 搬来：`covSnap`、`covChanged`、`covAt`、`tween`、`cancelTween`（lab `:15-68`）；`rfTween()`（lab `:70`）改为 `canTween() = !reduced() && degrade() < 2`。
- 判定（lab `:25-34`）：只有同一个世界、同样的点数、同样的小时范围下，某个「案件 × 机器」轨道的点覆盖度变了，才算变。所以：
  - 世界切换（世界不同）、窗口变宽（点数不同）、整点换了小时轴（`h0` / `h1` 不同）、换语言（覆盖度不变）、悬停（覆盖度不变）、首次绘制（没有上一帧）都不补间。
  - **整分钟**：运行中的会话每分钟长一点，覆盖度会变，所以每分钟有一次补间。这正是 RETROSPECTIVE「此刻每分钟 / 5 分钟刷新时的逐条补间」的原意，保留。
  - **重挂载 / 语言 / 自己的写入带回来的回答**（critic r1 MAJOR 5）：换页离开 此刻、不到 gcTime（默认 5 分钟）就回来时，运行图先用缓存里的旧数据画一次，把它记成「上一帧」，随后挂载时的重取带回新数据，覆盖度变了。这不是轮询带来的变化，不补间：变了的那一次绘制先问 `answerJustSkipped()`（§4.2），为真就直接画终态并更新「上一帧」。整分钟的补间没有回答，不受影响。
- 画法（lab `:36-53`）：里 变了的点按覆盖度从旧到新渐变；表 一段条新增的点从左到右出现、去掉的点从右到左消失（长度在补间）。`d(DUR.base)`，`EASE.out`，没有幽灵（与 M6 的结论一致）。
- 接线（lab `src/pages/now/RunChart.tsx:56-58,68-77`）：`useCanvas` 的绘制回调里记上一帧的覆盖度；变了就先画 `e = 0` 的一帧，再交给 `tween` 逐帧画，补间期间 `useCanvas` 的 `run()` 不另外画。新补间替换同一画布上还在跑的那个；画布卸载时 `cancelTween`。
- 屏幕上看到的：轮询带来新会话时，运行图上那一段条在 260ms 内长出来（表）或亮起来（里），别的条不动。
- **用户自己的写入不起补间**（O2 review LOW-7，O3 修）：起补间还要 `!writeWindowOpen()`（`api/dataChange.ts`：写入窗口开着，或 `LIMIT.landed` 内有过一次 `setQueryData`）。今天 此刻 上没有会改覆盖度的写入，这是给以后的写入留的闸。
- **接受**（O2 review LOW-1）：补间进行中 260ms 内又来一次改了覆盖度的真变化，新补间从上一个补间的终点开始，不从屏幕上的中间态开始（画面先跳到上一个终点）。要两份改了覆盖度的回答落在同一个 `d(DUR.base)` 里，罕见。
- **接受**（O2 review LOW-2）：在 DL2 等 8px 字体切片的那一次绘制里起的补间，帧会用回退字体画在恢复回来的旧图上。要在 8px zh 切片加载期间来一次覆盖度变化，实际到不了。

### 5.3 月历

- 里 画布（lab `src/pages/now/TimeStrip.tsx:92-110`）：记上一帧每天的工时档；有天的档变了，这些格按档位渐变（`lv()` 取两档之间的亮度，lab `:170-171`），其余格不动。
- 表 DOM 格（lab `:112-124`）：`useLayoutEffect([hours, grid, omote])` 记每个 `.day[data-date]` 的计算底色；底色变了的格 `el.animate([{ backgroundColor: 旧 }, { backgroundColor: 新 }], { duration: d(DUR.base), easing: EASE.out })`。
- 两者都在 `canTween()` 为假、或 `answerJustSkipped()` / `writeWindowOpen()` 为真时直接画终态（同 §5.2）。首次绘制、换世界不补间（上一帧在另一个世界时清空记录，lab `:98`）。

- **接受**（O2 review LOW-4）：表 格的两处防护（`shown !== bg`、`sig` 里的 `className`）没有用例钉住。去掉它们只会多一个不改颜色的 WAAPI，或在别的页面改了 `prefs.cal` 之后留下一次过时的 `was.bg`，都看不出来。

### 5.4 离开实验室的形态

`lab.rf >= 1`（lab `src/pages/now/labTween.ts:70`）→ `canTween()`，另加 `answerJustSkipped()` 的判断（实验室没有）；`labTw` ref 改名 `tw`；文件 `labTween.ts` → `tween.ts`。注释引用本设计 §5，不写 lab 行号。

## 6. MQ3：所有被截断的行常驻滚动（O3）

### 6.1 范围：全部 `<Led clip>`

转正后的跑马灯挂在 `<Led>` 自己身上（`clip` 为真即注册），调用方不用改。按 RETROSPECTIVE 的教训，全部实例列出（main，共 **65 处 / 31 个文件**；命令 `grep -rnE "(^|[ {])clip( |$|/|>|=)" web/src | grep "\.tsx:" | grep -v "ui/Led.tsx\|components/InlineEdit.tsx"`：去掉 `ui/Led.tsx` 自身，以及 `components/InlineEdit.tsx:120-122,129` 里一个叫 `clip` 的局部变量，它不是 `<Led clip>`）：

| 区域 | 文件:行（main） |
|---|---|
| 此刻 | `pages/now/RunRows.tsx:22,37,38`、`NextRows.tsx:22,25,55`、`PlanRows.tsx:54,97,100`、`InfoPanel.tsx:49`、`CostPanel.tsx:24`、`RunChart.tsx:118,119`、`TimeStrip.tsx:69,214` |
| 案件 | `pages/TasksPage.tsx:147,148` |
| 计划 | `pages/PlanPage.tsx:155,156,178,184`、`pages/plan/Timetable.tsx:52,118,121`、`pages/plan/Judge.tsx:34,42` |
| 时间线 | `pages/timeline/DayList.tsx:113,131` |
| 週報 | `pages/ReportPage.tsx:257` |
| 统计 | `pages/StatsPage.tsx:99,195`、`pages/stats/AiCol.tsx:45,53,54,73,97,123`、`ShareCol.tsx:46,47,62,76`、`TimeCol.tsx:37,71`、`RhythmCol.tsx:62`、`ViewFrame.tsx:63,78`、`EChart.tsx:170`、`parts.tsx:27`、`views/Headlines.tsx:83,85,87,90`、`views/Plans.tsx:37,49,50`、`views/Compute.tsx:46,47`、`views/Sunburst.tsx:44,51`、`views/Density.tsx:36`、`views/Stream.tsx:47`、`views/Terrain.tsx:43` |
| 说明 | `pages/UsagePage.tsx:35` |
| 浮层 | `ui/ov/led.tsx:26`（窗口标题；抽屉标题走 `LedLines`，见下） |
| 多行 | `ui/LedLines.tsx:42`（每一行都是 `clip`） |

- **静态的 `ui` 说明文字也会滚**：例如统计页的 `sv-cap` / `st-note` 说明、`sv-thin` 空状态。实验室就是这样注册的（每个 `<Led clip>` 都注册，lab `src/ui/Led.tsx:101`），用户选的是「全部」。它们只有在窄窗口下真放不下时才滚。
- **`LedLines` 的行不会滚**：每一行已经按宽度切好（main `src/ui/LedLines.tsx:12-13` 的注释：「a line never needs the `clip` each board still carries as a last guard」），放得下，所以只注册、不滚。
- **不是 `clip` 的板不变**：今天非 `clip`、非 `fit`、非 `wrapInk` 的板 hover 时跑马灯（main `src/ui/Led.tsx:87`、`src/led/board.ts:91-99`），照旧。

### 6.2 行为

- 判定 `canCrawl() = !reduced() && degrade() < 2`。
- **为真**：板子去掉截断（`ledSegs` 不再 `clipSegs`，main `src/ui/Led.tsx:68-71`；实验室用 `unclipped` ref，lab `src/ui/Led.tsx:60,73`），显示完整文字。文字放得下就不动；放不下就常驻滚动，不需要 hover：
  - 每块板有自己的起步等待 `autoHold = MARQUEE_STAGGER × (1 + 序号 % 8)` 毫秒（序号 = 注册顺序）。等完后按 `CRAWL.dotMs` 每点向左走到尾，停 `CRAWL.endHold`，跳回开头，停 `CRAWL.restartHold`，再走（今天 hover 跑马灯的同一节奏，main `src/led/board.ts:108-116`）。
  - **错开必须在页面加载和每次换字后都成立**（critic r1 MAJOR 1）：注册发生在 `<Led>` 建板的 layout effect 里，那时板子还没有字；随后第一次 `set()` 会把 `scroll / hold / started` 清零（main `src/led/board.ts:74`），roll 结束后 `frame()` 又在 `scroll === 0 && hold <= 0 && !started` 时把 `hold` 设为 5000（main `:115`），于是所有板子在各自 roll 结束约 5s 后一起起步（实验室是在面板上切 MQ3 才看到错开，走的是重判那条路）。转正：`Board` 记住 `autoHold`；`auto` 时 `set()` 不清零，而是 `scroll = 0; hold = autoHold; started = true`。所以每次换字都从头开始，并按自己的 `autoHold` 起步。过渡期间（`t < 1`）不滚（main `:108`）。
  - **零宽 / 隐藏的板不滚**（critic r1 MINOR 11）：`overflows()` 加 `this.nx > 0`。否则 `nx = 0`（`display:none`、jsdom 里所有盒子都是 0）的 `auto` 板会一直认为放不下、一直跑循环。
  - 鼠标移上去不打断（lab `src/led/board.ts:154`）。
- **为假**：保持今天的「…」截断，不滚。
- 屏幕上看到的：此刻 里一个长案件名在页面打开（它自己的入场 roll 结束）后约 0.6–4.8s 开始向左慢慢走，走完停 1.6s、跳回开头、停 5s 再走；同一页上几条长名字起步时间不同，不会一起动；名字换了（轮询）就从头按自己的等待重来。

### 6.3 两个世界的引擎

- **里**：板子自己的点阵滚动。`Board` 新增 `crawl(hold)` / `crawlOff()`（由 lab `src/led/board.ts:162-173` 的 `labMarquee` / `labMarqueeOff` 改名），`auto` 标志让 `overflows()` 不要求 hover（lab `:149`）。
- **表**：板子的画布在 表 是隐藏的，看到的是墨字孪生体。墨字 `style.textOverflow = "clip"`，`scrollLeft` 按同一节奏推进：每 `CRAWL.dotMs` 走一个 `PITCH`（lab `src/ui/labMarquee.ts:42-71`）。所有墨字共用一个 rAF 循环。
  - **放得下的墨字闲置，不让循环继续**（critic r1 MAJOR 2）：实验室里只要某一项在滚动表里，`more = true` 就成立，放得下（`span <= 1`）的项也照样 `continue`（lab `:56-70`），所以 表 下循环一直以 60Hz 跑，每帧对每条 clip 读一次 `scrollWidth / clientWidth`。转正：一项测得 `span <= 1` 就标为闲置，不算 `more`，之后的帧不再读它；全部闲置时循环停下。
  - **唤醒**：`<Led>` 的 paint（文字变了）和 relayout（ResizeObserver，main `src/ui/Led.tsx:76-81,96-100`）调 `marqueeTouch(entry)`：闲置项重新进入循环（下一帧重测），并且换字时 `x = 0`、`scrollLeft = 0`、`hold = autoHold`（与 里 的换字规则一致，critic r1 MINOR 12）。
  - **还要唤醒的三种情况**（critic r2 MAJOR 2：墨字变宽而父元素尺寸不变，RO 观察的是 `cv.parentElement`，main `src/ui/Led.tsx:96-99`，不会报）：
    - Web 字体到位：`ensureWebFonts()` 在 V2App 挂载时才开始加载（main `src/V2App.tsx:57`），首屏用回退字体测得「放得下」就闲置了。`ui/marquee.ts` 监听 `document.fonts` 的 `loadingdone`（没有 `document.fonts` 时跳过），全部唤醒。
    - 表 字体偏好切换（`data-font`，main `src/V2App.tsx:78`）：§6.3 的 `MutationObserver` 的 `attributeFilter` 由 `["data-world"]` 改为 `["data-world", "data-font"]`，变了就全部唤醒。
    - 换字时的滑动：滑动期间文字包在 `.iw` / `.ch` 里（`ink/fx.ts` 的 `swap`，main `src/ink/fx.ts:43-49`，它不返回动画），测量可能不准。`<Led>` 在 `swap` 之后取 `ink.getAnimations({ subtree: true })`，全部 `finished`（含取消）后再 `marqueeTouch` 一次。
  - **闲置项保留省略号**：闲置时 `textOverflow` 恢复成原值（「…」），只有真正在滚的项才设 `"clip"`（实验室在 `inkStart` 里一开始就设 `"clip"`，lab `src/ui/labMarquee.ts:44`，放得下的行若漏了唤醒，会被硬切、连「…」都没有）。所以即使漏了一次唤醒，也只是退回今天的样子。
- **实现时补的两处**（O3）：（1）里：`Board.resize()` 末尾，`auto` 且溢出就 `kick`。`relayout` 是 `resize()` + 同文字的 `set()`，后者签名不变直接返回、不 kick，所以盒子变窄（或从 `nx = 0` 变出宽度）的 `auto` 板原来永远不会开始滚。（2）表：「是不是换字」在墨字循环测量时比较 `textContent`，不在唤醒时比较：`swap` 滑动结束后的那次唤醒可能早于 `ink/fx` 的 `done()` 把 DOM 恢复一个微任务，唤醒时记下的会是「新字 + 旧字幽灵」，之后任何一次同文字的唤醒（relayout、`loadingdone`、`data-font`）都会把正在滚的行打回开头。
- **换世界**：`ui/marquee.ts` 用 `MutationObserver` 看 `<html data-world>`（以及 `data-font`，见上）（lab `:75-84`），变了就对所有注册项重判：里 → 表 时停板子的滚动、开墨字的滚动，反之亦然。

### 6.4 15fps

- 常驻滚动的帧（`auto && t >= 1 && overflows() && !glowCells && !phos`）：距上次绘制不到 `CRAWL_FRAME_MS` 就跳过绘制，但仍让循环继续（lab `src/led/board.ts:185-188`，去掉 `perfCapped()`）。另外 hold 期间 `scroll` 不变，这些帧也不画（实验室每 66ms 重画一张不变的画面）。墨字循环同样（lab `src/ui/labMarquee.ts:61`）。
- 过渡中（`t < 1`）、余辉 / 磷光期间的帧**不限**：限帧只针对滚动本身。实验室在 DG2 下也给余辉限帧（lab `:185` 的 `perfCapped() && this.glowCells`），DG2 不转正，这一条去掉。
- hover 跑马灯（非 `clip` 板）不限帧，和今天一样。

### 6.5 `ui/marquee.ts`

由 lab `src/ui/labMarquee.ts` 改写，只留 MQ3：

```ts
export interface ClipEntry { board: Board; ink: HTMLElement; open: (on: boolean) => void }
export function registerClip(e: ClipEntry): () => void;   // <Led clip> 的板子建好后调；返回清理
export function marqueeResync(): void;                    // V2App 的 prefs.anim effect 调
export function marqueeTouch(e: ClipEntry): void;         // <Led> 的 paint / relayout 调：唤醒闲置项，换字时复位（§6.3）
export function __resetMarqueeForTests(): void;
```

- 每个注册项的状态：`shown`（是否已去掉截断）、`world`、墨字滚动的状态。`sync(e)`：`on = canCrawl()`；`on` 或世界变了才动（lab `:28-38` 去掉 `lab.mq`、`hover`、`wantAuto` 的 MQ2 分支）。
- 重判的时机：注册时；`marqueeResync()`；`matchMedia` 的 `change`；`data-world` 变化。**不再**有每 500ms 一次的定时重判（lab `:79`）：那是给 MQ2 的「选中行会移动」（`.row.run, .sel`，lab `:26`）用的，MQ2 落选。
- **不再**给画布和墨字挂 `pointerenter` / `pointerleave`（lab `:90-97`）：MQ1 / MQ2 的 hover 落选，MQ3 不看 hover。
- 清理：取消墨字滚动、`scrollLeft = 0`、恢复 `textOverflow`；若 `shown`，`crawlOff()` 并 `open(false)`（lab `:99-105`）。`<Led>` 的卸载清理（main `src/ui/Led.tsx:101-110`）里调。
- `marqueeResync` 由 V2App 在 main `src/V2App.tsx:84-88` 的 `[prefs.anim]` effect 里调。

### 6.6 离开实验室的形态

`lab.mq` 门、`onLab(relist)`、`attach` / `detach` 两段式、`labClip`、hover 监听、500ms 定时器、`perfOpen("marquee")`（lab `src/led/board.ts:198`、`src/ui/labMarquee.ts:66`）全部去掉；`perfCapped()` 换成固定的 `CRAWL_FRAME_MS`。

## 7. HU1：采集 uptime 板（O4）

- **位置**：桌面 此刻 侧栏，`InfoPanel`、`CostPanel` 之后（实验室的位置，lab `src/pages/NowPage.tsx:79-80`；main `src/pages/NowPage.tsx:76-78`）。包一层 `<Mod id="now.uptime">`，`MODULES` 加 `{ id: "now.uptime", page: "now", labelKey: "mod.now.uptime" }`（main `src/world/modules.ts:6-22`），所以 表 的「隐藏模块」可以关掉它，默认不隐藏（main `src/prefs/defaults.ts:14` 不改）。
- **文案进 `i18n/strings.ts`**（实验室写死在组件里，lab `src/pages/now/LabUptime.tsx:26`）：`now.uptime.title` zh「采集 · 24 小时」/ ja「収集 · 24 時間」/ en「HARVEST · 24H」；`mod.now.uptime` zh「采集记录（24 小时）」/ ja「収集履歴（24 時間）」/ en「Harvest (24 h)」。
- **数据**：用现成的 `useMachineRuns()`（main `src/api/queries.ts:154-157`，5 分钟轮询），不再自己写 `useQuery`（lab `:40`）。服务端每台机器 24 个小时槽（main `server/src/routes/meta.ts:24-31`）。数组形状校验照 lab `:42`。
- **新文件 `pages/now/Uptime.tsx`**（由 lab `LabUptime.tsx` 改写）：标题一块 `<Led ui size={12} tier={2} fit>`；每台机器一行：`<Led tier={2} fit text={machineLabel(name)}>` + 一块画布（`useCanvas`，`dataDeps: [r.hours]`）。
  - 里：每格 3 × 3 个点，在页面点阵上；有采集 `lit(C.GREEN)`，没有画暗点（lab `:97-113`）。
  - 表：每格一个实心块；有采集用 `#0e7c86`（与 `ov.css` 的 `--color-accent` 同值，main `src/styles/ov.css:19`），没有用 `#e3e7ec`（`--ov-line`，main `ov.css:40`）。写成模块常量并注明来源。
  - CSS 进 `v2.css`（实验室运行时插 `<style>`，lab `:28-31`），类名 `now-up`、`now-up-g`、`now-up-cv`。
- **闪**：
  - 触发：某台机器的 `last_run_at` 与这一行上一次看到的不同（lab `:63-80`），且 `answerJustSkipped()` 为假。首次渲染（上一次未知）、换语言（`last_run_at` 不变）、换世界（不在依赖里）都不闪。
  - **重挂载的迟到回答不闪**（critic r1 MAJOR 5）：换页离开 此刻、不到 gcTime 就回来，新的 `UptimeRow` 先用缓存里的旧 runs 渲染，把旧的 `last_run_at` 记成「上一次」；随后挂载时的重取带回新的 `last_run_at`。这次回答带 `mount` 标记，被判定跳过，`answerJustSkipped()` 为真，所以不闪，只更新「上一次」。Mac 每 15 分钟采集一次，这种情况经常发生。
  - 闪的样子：最新一格（第 24 格）的颜色 `brighten(色, glowLevel(经过, d(DUR.glow)))`，用 `led/glow.ts` 的同一曲线（O1）。
  - `reduced()` 或 `degrade() ≥ 3` → 不闪；闪的中途 `reduced()` 变真 → 下一帧画终态（lab `:72`）。
  - 不常驻动：闪完循环停下；画布卸载时取消 rAF（lab `:81`）。
- **高度**（用户 11/16 定，O4 预检第 1 项在 1920 × 873 里 失败之后：`evidence/failures/step_31_attempt_1.md`）：侧栏 `overflow:hidden`（main `src/styles/v2.css:470`），`今日安排` 是侧栏里唯一会让出高度的块，新板子全部从它里面扣，1920 × 873 里 被扣到 0 行。所以 **uptime 板只在侧栏放得下时显示**：
  - 规则：`RunRows` / `NextRows` / `PlanRows` 各保底 1 行可见；在此前提下 uptime 板能**完整**放进 `.side` 剩下的高度才渲染，否则整块不渲染（不显示半块，不改别的模块的布局）。两个世界相同；表 的「隐藏模块」`now.uptime` 仍然优先（隐藏就不挂载）。
  - 怎么量（不随板子自己显隐而变，所以不会「显示 → 行变少 → 隐藏 → 行变多 → 显示」地闪）：其它模块的最小高度 = 侧栏里除 uptime 外每个子块的当前高度之和，把 `.plan-rows` 的当前高度换成「1 行」（它的行的自然总高与第一行高取小），再加上保底到 1 行时会出现、现在还没出现的「还有 N 条」一行；`.dep` 被挤得比内容矮时（表 隐藏了今日安排，`.dep` 成了让出高度的块）按它的内容算（O4 review LOW-1）；板子的高度是它上一次显示时量到的高度（按机器数 × 世界记；机器数或世界变了、还没量过时先挂上量一次，在同一个 layout effect 里决定，绘制前完成）。`最小高度 + 板子高度 ≤ 侧栏高度` 才显示。两边都与板子当前是否显示无关，不需要另加滞回。
  - 第一份回答到之前（`useMachineRuns` 还没有数据：首次加载，或第一次就失败）不显示：那时只知道 0 行，只有标题的板子更容易放得下，先显示标题、回答到了再收掉，就是一次闪（O4 预检用 `?delay=800-1500` 在 1920 × 873 里 量到：标题显示约 1.1s 后消失，计划行 2 → 4）。回答到了但没有合法的行（不是数组 / 全是坏行）时同样不显示：只有标题的板子不带任何信息（lead 11/16 定）。
  - 板子的高度不能取决于挂载后才写进去的文字（O4 review HIGH-1）：表 的机器名是 `<Led>` 的墨字孪生体，字在字体到位后的被动 effect 里才写，比量高度的 layout effect 晚；空的墨字按 `v2.css` 的 `min-height:1.25em` 与写满时（`line-height:1.25`）同高，否则先量到矮的板子 → 显示 → 今日安排被挤到 0 行 → 再收掉。
  - 何时重算：每次渲染（此刻 每分钟和每次数据变化都会重渲染）、侧栏及其子块、`.dep` 的子块、`.plan-rows` 的尺寸变化（ResizeObserver：窗口缩放、字体到位）。
  - 不显示时：`<section class="now-up" hidden>` 不含任何内容（没有画布、没有 rAF），它的 `[data-mod]` 外框由 `v2.css` 的 `:has(>.now-up[hidden])` 收成 `display:none`，不留 7px 的内边距。因为没有行（还没回答 / 没有合法行）而不显示时带 `data-empty`；表 里侧栏只剩它一个模块时，右栏和分隔线一起收起（O4 review LOW-2）。因为放不下而不显示时不收：空间就是按这一栏量的，收了会一直放不下。
  - demo 预检照旧手动看 1440 × 800 与 1920 × 873 两个世界，记录板子显示与否（demo 2 台机器，prod 3 台）。
- 离开实验室的形态：`lab.hu` 与 `useSyncExternalStore(onLab)`（lab `:33-36`）、`data-lab="hu1"`、`perfSpan` / `perfCapped` 限帧（lab `:70,73`）、组件内 `whiten` / `easeOut` / `STEPS` / `WHITE`（lab `:27,90-93`）全部去掉，换成 `led/glow.ts`。

## 8. 规格「直接修」：逐条核对 main HEAD

规格 §直接修的 7 条，到 main 438e1c03 **全部已关**，本轮没有遗留：

| 条目 | 关闭于 | 证明（main） |
|---|---|---|
| TaskDrawer「已排除」`display:flow-root` | N6 398b1cc0 | `src/pages/tasks/TaskDrawer.tsx:250-251` |
| `useExpand` 展开中内容变高时结尾跳 | N6 b66cccc2 | `src/motion/expand.ts:41-48`：结束时再量一次，变了就补一段 `d(DUR.tap)` 补间 |
| 页面卸载时 Drawer `Body` 克隆整个抽屉 | N6 d840d1f6（不需改代码，测试钉住） | `src/ui/Drawer.tsx:104`（注释）、`test/ov/drawer-unmount.test.tsx`；`step_26.md`「Drawer 清理顺序」 |
| InlineEdit 补间期间父元素不裁剪 | N6 8cfb6ae3 | `src/components/InlineEdit.tsx:125-127` |
| §9「行走 swapIn(dir=0)」 | N6 ec4ddaf2 后**撤回**（表 会入场两次） | `src/pages/plan/Timetable.tsx` 里没有 `swapIn`（`grep -n swapIn web/src/pages/plan/Timetable.tsx` 为空）；`evidence/step_26_audit.md` #5「item 5 已撤回」；RETROSPECTIVE 第 2a 轮「N6 item 3 不修、item 5 撤回」 |
| 手机 Sheet 跟随主题（MT） | N1 | `src/m/ui/Sheet.tsx:14` `useSyncExternalStore(subscribeMTheme, …)` |
| 手机三处 placeholder 闪（MD） | N1 + N6 8b3e26ae | `src/api/queries.ts:907`、`src/m/pages/Timeline.tsx:36-37`、`src/m/pages/Stats.tsx:44-51` |

所以建议拆分里的「O4 剩余直接修 + LOW」没有内容：r2 review 的 LOW（余辉判定的测试、跳过标记）属于 O1 的代码，在 O1 里先写测试；DG 复位的 LOW 随 DG 作废。O4 改为 HU1（§12）。

## 9. 删除清单（只在实验室里，不进 main）

转正在新分支上从 main 写起，「不移植」就等于删除：

| 实验室里的东西 | 处置 |
|---|---|
| `src/motion/lab.ts`（`lab` 对象、`onLab`、`labChanged`、`labHooks`、`LabQuery*`） | 不移植 |
| `src/motion/perfLog.ts`（DG1 / DG2、`window.__motionPerf`、`wl-perf` 事件、`CAP_MS`） | 不移植；`CAP_MS` 的值变成 `CRAWL_FRAME_MS` |
| `perfOpen` / `perfSpan` 的调用：lab `src/motion/flip.ts:84`、`src/motion/page.ts:63,88-89`、`src/motion/langHold.ts:16,30,44`、`src/world/transitions.ts:202,212`、`src/led/board.ts:118,198`、`src/pages/now/LabUptime.tsx:70` | 不移植（这些文件在 main 上保持原样） |
| `src/App.tsx` 的 `labHooks.qc` | 不移植 |
| `src/api/useApiLang.ts` 的 `labHooks.langRefetch?.()` | 换成 `markLanguageRefetch(qc)`，位置移到 cancel 之后（§4.2） |
| `src/ui/labGlow.ts` | 判定 → `src/api/dataChange.ts`；下划线 → `src/ui/changeMark.ts` + `v2.css` |
| `src/ui/labMarquee.ts` | → `src/ui/marquee.ts`，只留 MQ3 |
| `src/pages/now/labTween.ts` | → `src/pages/now/tween.ts` |
| `src/pages/now/LabUptime.tsx` | → `src/pages/now/Uptime.tsx` |
| RF0–RF2、MQ0–MQ2、HU0 作为独立状态（`lab.rf >= n`、`lab.mq === 2`、`.row.run, .sel`、hover 监听、500ms 定时器） | 只留胜出的一种行为 |
| 运行时插 `<style>`（`labUnderline`、`LabUptime`） | CSS 进 `v2.css` |
| `web/demo/lab/panel.ts`、`web/demo/entry.ts` 的 `?lab=1` 挂载（lab `:44-45`） | 不移植 |
| `web/demo/fetch.ts` 的「数据变化」数据步骤（lab `:27-149`，`labArmData` / `labBump` / `perturb`） | 不移植。单元测试直接用 `QueryClient` 造回答，不需要它；demo 预检和 prod 抽检共用一段页面内的 GET 改写脚本（§10.2），不进 `web/` |
| `test/motion/lab-guards.test.tsx` | 不移植；守卫的意图（`reduced()` 下什么都不动）改写进各件的测试（§10.1） |
| `test/motion/tokens.test.ts:40-41` 的实验室改法 | 按 §2 重写（排除三个键） |

**lab 残留检查**（下文称「lab grep」）：

```bash
grep -rnE 'motion/lab|perfLog|perfOpen|perfSpan|perfCapped|__motionPerf|wl-perf|labHooks|labClip|labGlow|labMarquee|labUnderline|labDiff|LabUptime|labTween|rfTween|\blab\.(rf|mq|hu|dg|speed)\b|wl-lab2b|\blab-(up|ul)\b|labArmData|labBump|/lab\b' web/src web/test web/demo
test ! -e web/src/motion/lab.ts && test ! -e web/src/motion/perfLog.ts && test ! -e web/demo/lab || echo STOP
```

第一条必须没有输出。11/15 实测：main 438e1c03 上 0 处，实验室 worktree 里 156 处。r2a 的 lab grep（r2a §3）也照跑，仍须为空。

## 10. 验证

### 10.1 自动测试（每子项各自补；先红后绿；三道关：连跑 20 次、shuffle seed 1 / 3、全量）

- **全局固定降级级别**（critic r1 MINOR 8）：`degrade()` 在没设 `wl-degrade` 时看 `navigator.hardwareConcurrency`（main `src/motion/perf.ts:22-23`），jsdom 里它是 `os.cpus().length`（`node_modules/jsdom/lib/jsdom/living/navigator/NavigatorConcurrentHardware-impl.js:5-6`）。测试 job 跑在 `ubuntu-latest`（`.github/workflows/ci.yml:94`，`app` job），核数 ≤ 4，得到级别 1；Mac 上是 0。O1 之后磷光只在级别 0 出现，会改变**已有**测试里板子的行为（循环寿命、`dotsOf` 次数），Mac 与 CI 不一致。所以 O1 Task 48 在 `test/setup.ts` 的 `beforeEach` 里 `vi.spyOn(navigator, "hardwareConcurrency", "get").mockReturnValue(8)`（critic r2 MINOR 1）：核数在每个环境都是 8，没设 `wl-degrade` 时 `degrade()` 恒为 0。
  - 不用 `localStorage.setItem("wl-degrade", "0")`（r2 版的写法）：10 个测试文件里有 22 处 `localStorage.clear()`（含 `LedLang`、`V2App`、`world`、`lang-refetch`），会把它冲掉、又回到按核数判定；而且它会让 `test/motion/perf.test.ts:23-26`「a bad value is ignored」变红（`?degrade=7` 不动这个键，`toBeNull()` 会读到 "0"）。
  - `afterEach` 的 `vi.restoreAllMocks()`（main `test/setup.ts:27`）每个测试后撤掉这个桩。`perf.test.ts` 用自己的 `cores(n)`（`:5`）再 `spyOn` 一次，覆盖返回值；`:21` 的 `vi.restoreAllMocks(); cores(8)` 撤掉后自己重设，所以它的 4 条用例照旧由自己控制。要测别的级别的用例照旧设 `wl-degrade`（`test/world.test.tsx:392`、`test/motion/canvasGhost.test.tsx:64`）。
  - Mac 本来就是级别 0，所以 Mac 上预期没有用例变化；Task 48 跑一次全量确认，有变化的逐个列进 checkpoint。

| 子项 | 测试 |
|---|---|
| O1 | `test/api/dataChange.test.ts`（真 `QueryClient`，`queryFn` 由测试控制）：首次回答不算；相同数据的重取不算；数据变了算，`LIMIT.landed` 后 `dataJustChanged()` 回到假；语言重取的回答不算，之后一次真变化算；§4.2 S1 两条、S2 三条、S3 三条、取消一条、自己的写入八条（含 `write` 标记在重取失败后保留、`ownRefetch` 包住重试 `refetch()`）；`answerJustSkipped()` 在跳过一次带标记的回答后 `LIMIT.landed` 内为真、之后为假；退订后什么都不记；`markLanguageRefetch` 在没 watch 时不抛、不留标记。`test/led/glow.test.ts`：`glowLevel(0)=1`、`glowLevel(total)=0`、分 16 级单调不增；`brighten` 缓存、非 hex 原样。`test/led/board-glow.test.ts`（沿用 lab `test/motion/lab-guards.test.tsx:15-18` 的 `bits` 替身）：余辉格只含新亮 / 换色的点；`d(DUR.glow)` 后清掉、循环停（`isLive` false）；速度 0.5 时 1× 的结束时刻仍在余辉中；`reduced()` 不产生；中途 `reduced()` 下一帧清掉；`degrade()=3` 不产生；磷光：里 有动画的过渡产生，`data-world=omote` 不产生，`animate:false` 不产生，`degrade()≥1` 不产生，`d(DUR.phosphor)` 后清掉。`test/ui/led-glow.test.tsx`：§4.5 表里的 11 条（这就是 r2 review M8–M10 要的判定测试）。`test/ui/changeMark.test.ts`：加 `chg`、动画结束移除、`reduced()` 不加。`tokens.test.ts`：§2 的三处改动；`FILES` 含 `src/ui/changeMark.ts` |
| O2 | `test/now/tween.test.ts`：`covChanged` 对世界 / 点数 / 小时轴不同返回假、覆盖度变了返回真、新轨道有亮点返回真；`covAt` 里 线性插值、表 新增从左到右 / 去掉从右到左；`tween` 跑 `d(DUR.base)`、新的替换旧的、`cancelTween` 后不再画、`reduced()` 直接画终态。`test/now/runchart-tween.test.tsx`：L 变了触发逐帧绘制；首次绘制、换世界、换语言、悬停、覆盖度相同的整分钟都不补间；运行中会话长了一分钟会补间；**缓存里有旧数据 → 重挂载 → 挂载时的重取带回新覆盖度：不补间**（MAJOR 5）；`degrade()=2` 不补间；卸载后无残留 rAF。`test/now/month-tween.test.tsx`：表 只对底色变了的格 `animate`、里 只对档位变了的格渐变、首次不动、重挂载的迟到回答不动 |
| O3 | `test/ui/marquee.test.ts`：每个 `<Led clip>` 注册、卸载注销；`canCrawl()` 为真时去掉截断并 `crawl(hold)`（里）/ 墨字滚动（表）；**注册 → 第一次 `set()` → 首次滚动在约 `autoHold` 后开始，不是 5000ms 后**；**`auto` 下换字后照样按 `autoHold` 起步**（MAJOR 1）；`reduced()`、`degrade()=2` 保持截断不滚；`marqueeResync()` 在 `anim=off` 后恢复截断、`scrollLeft=0`；`matchMedia` 的 `change` 同样；换世界换引擎；**表：放得下的行不留 rAF**；**文字变长（`marqueeTouch`）后开始滚**；**换字后从头滚**（MAJOR 2、MINOR 12）；**字体到位（`loadingdone`）、`data-font` 变化、换字滑动结束后唤醒**；**闲置项保留「…」**（r2 MAJOR 2）；非 `clip` 板的 hover 跑马灯不变。`test/led/board-crawl.test.ts`：`auto` 时不需 hover 就滚；两次绘制间隔 < `CRAWL_FRAME_MS` 的帧跳过绘制但循环继续；`t < 1` 的帧不限；**滚动中又有余辉的帧不限**（MINOR 2）；**`nx = 0` 的 `auto` 板不进循环**（MINOR 11）；`crawlOff()` 后回到静止；hover 不打断 `auto` |
| O4 | `test/now/uptime.test.tsx`：每台机器一行、24 格亮暗与 `hours` 一致（数 `lit` / `fillRect` 调用）；`last_run_at` 变了闪一次，持续 `d(DUR.glow)`；首次渲染、换语言（`last_run_at` 不变）、换世界不闪；**缓存里有旧 runs → 重挂载 → 挂载时的重取带回新 `last_run_at`：不闪**（MAJOR 5；用不同的数据重挂载，否则测试空过）；`reduced()`、`degrade()=3` 不闪；表 隐藏 `now.uptime` 时不渲染；三语文案存在；非数组 / 坏行的回答不崩 |
| 全部 | `test/m/boundary.test.ts`、`test/m/no-led.test.ts`；`test/motion/tokens.test.ts`（豁免仍 11）；lab grep 为空（§9 与 r2a §3 两条） |

### 10.2 demo 预检（合并前，Mac）

- 运行：`cd web && npx tsc -p demo && node scripts/build-demo-db.mjs && npx vite --mode demo --port <自己的端口>`，打开 `http://localhost:<端口>/worklog-public/#/v2/now`（桌面宽）。
- **制造数据变化（GET 改写，demo 与 prod 共用）**：新文件 `docs/projects/2026-11-09-motion/tools/data-bump.js`（不在 `web/` 下，不进构建），在 DevTools Console 里粘贴执行。改写规则照搬实验室已验证过的 `perturb`（lab `demo/fetch.ts:27-149`），只是从 demo 的应答层挪到页面的 `fetch` 包装里：
  1. 包一层 `window.fetch`（api 客户端在调用时读全局 `fetch`，main `src/api/client.ts:31`）：非 GET 且不是 `/api/prefs` 的请求一律拦下、返回 403（2a 的写入防护，RETROSPECTIVE 第 2a 轮「写入防护」）。其中 `/api/diag/client` 的 keepalive POST（main `src/diag/report.ts:5,57-65`，页面报错时发出）单独计进 `__diag()`，其余计进 `__writes()`：脚本的改写让页面报错时不会被误判为「有业务写入」，而 `__diag() > 0` 本身就是要查的信号。
  2. 第一次 bump 前所有回答原样通过，同时记下本周时间线里的会话（lab `:114`）。粘贴后**先等到一份经过包装的时间线回答**（脚本打印「ready」）才允许 bump：否则 `/api/machines` 的那份可能先到、没有目标可改（顺序依赖）。第一次 bump 时选「本周已结束的会话里结束得最晚的那个」作目标，并在今天 05:00 之后、没有会话在跑的时段里找 30 分钟的空档（lab `:61-74`）。**找不到目标**（例如周日 05:00 刚过，本周还没有已结束的会话）时，`__bump()` 抛错并打印原因，不静默什么都不改。
  3. 第 n 次 bump 之后的 GET 回答（累计、粘性，下一次真轮询不会把它改回去，lab `:27-39`）：
     - `/api/weeks/*/timeline` 与 `/api/stats/sessions`：目标会话的最后一段区间延到现在、并每次早开始 5 分钟，再加 n 段 30 分钟的空档区间；`active_intervals` / `intervals`、`started_at`、`ended_at`、`active_minutes`、`minutes_effective`、今天那份拷贝的 `minutes_on_day`、`tokens.cost_usd` 一起改（lab `:81-107`、`:129-137`）。`useNowData` 读 `minutes_on_day`（main `src/pages/now/useNowData.ts:55`），月工时按区间算墙钟（main `src/pages/now/useMonthHours.ts:33`），所以运行图、运行中时长、月历都会变。
     - `/api/machines`：只有目标会话的机器 `last_seen_at` = 现在（改别的机器会让它们在跑的会话被判结束，lab `:125-128` 与 `:31-35` 的注释）。
     - `/api/machines/runs`：每台机器最新一格 = true、`last_run_at` = 现在（lab `:117-124`）。
     - `/api/tasks`：第一个 open 案件 `hours_manual` + 0.5n（lab `:138-142`）。
  4. 导出 `__bump()`：先断言 `document.visibilityState === "visible"`（否则 react-query 的 focusManager 不当它是获得焦点，什么都不取），n + 1，然后 `window.dispatchEvent(new Event("visibilitychange"))`。focusManager 监听的就是 window 上的这个事件（`node_modules/@tanstack/query-core/src/focusManager.ts:28`），默认 `staleTime` 0，所有 active 查询立刻重取：等于把 5 分钟的轮询提前，全部是 GET。
  5. 导出 `__arm()`（critic r1 MAJOR 6）：n + 1，但**不**派发 `visibilitychange`。下一次回答——也就是换页回来、重挂载时的那一次——才带变化。用来真正检验「换页 / 重挂载不亮、不补间、不闪」：只在数据不变时换页，不管 S3 和 `answerJustSkipped` 修没修，结果都是 0，是空测。
     - **绕行页必须不读数据**（critic r2 MAJOR 1）：绕道「计划」是空测，因为计划页自己也观察 `keys.timeline(week,false)`（main `src/pages/plan/usePlanData.ts:33`），它挂载时的取先把变化拿走写进缓存；回到 此刻 时运行图是新组件、用的已经是变过的数据，随后的重挂载回答与缓存相同。所以一律绕道**说明页 `#/v2/usage`**：它只读打包进来的 `docs/guide/usage.md`（main `src/pages/UsagePage.tsx:2`），不调任何数据 hook。每次先在 Network 面板确认停在说明页期间没有 `/api/*` 的数据 GET（prefs 除外）；停留不超过 gcTime（react-query 默认 5 分钟，本应用没有改，`grep -rn gcTime web/src` 为空），否则缓存被回收，回来就是首次加载。
     - 经「计划」页的那一趟仍然做，但它检验的是计划页自己的板子（计划页挂载时那次带标记的回答不亮），写明。
  6. 导出 `__tier()`（critic r1 MAJOR 7）：只改写今天的 `/api/stats/sessions` 回答，让今天的墙钟分钟跨过最近的档界，然后派发 `visibilitychange`。档界是 1 / 240 / 420 / 570 分钟（main `src/pages/now/useMonthHours.ts:6-11`）；第 4 档（≥ 570）没有下一档。做法：从上一份回答按 05:00 日算出今天的墙钟分钟 m（区间并集，同 main `src/pages/stats/viz/wall.ts` 的算法）；规则（critic r2 MINOR 4：清晨今天 05:00 以来的空档可能放不下往上跨所需的分钟数，最多要 249 分钟）：
     - 先试**往上**：m < 570、且今天 05:00 到现在之间、不与已有区间重叠的空档总长 ≥ `下一档界 − m + 10` 分钟 → 加一个合成会话（新 id），区间可以拆成几段填进这些空档。
     - 放不下（或 m ≥ 570）就**往下**：把今天所有会话的区间从最晚的一段开始裁，裁到总长 = `当前档的下界 − 10` 分钟（m 在第 1 档时裁到 0，即去掉今天的区间）。m > 0 时总能做到。
     - m = 0（今天还没有记录）时往上只需要 10 分钟的空档；连 10 分钟都没有（05:10 之前）就抛错，说明原因。
     - 打印用了哪个方向和跨过的档界。一次 `__tier()` 一定跨档，不靠次数。`__bump()` 不再承担跨档：它的空档区间会并进目标会话被延长的最后一段（lab `demo/fetch.ts` 的 `patchOf` + `merge`），每次增加的分钟数不确定。
  7. 导出 `__writes()`：被拦下的业务写请求数（应为 0）；`__diag()`：被拦下的诊断上报数；`__previews()`：被拦下的 `POST /api/reports/<周>/pdf/preview` 数（编排页的 PDF 预览，只渲染、不存，所以不计进 `__writes()`；O1 review LOW-7）。
  8. **防护的范围**（O1 review LOW-8，只记录）：只拦同源、路径以 `/api/` 开头的非 GET 请求。三类请求原样放行、不计数：跨域请求；同源但不在 `/api/` 下的请求；`/api/prefs` 的任何方法（设计允许，偏好保护另有 before / after 比对）。review 逐一核对过：应用的每个 API 调用都经 `api/client.ts` 的 `reportingFetch` 或 `diag/report.ts` 的 `fetch(ENDPOINT…)` 发往 `/api/…`，`pdf.ts` 在调用时读全局 `fetch`；桌面没有 `sendBeacon`、XHR、WebSocket 或原生 `<form>` 提交，下载是 GET 的 `<a href>`。所以除 `/api/prefs` 外没有非 GET 请求能到达 prod。
  - 这段脚本只改浏览器里的回答，不改服务器，**刷新页面即失效**：刷新（以及从桌面切到手机外壳会重新加载的情况）之后要重新粘贴。所以「刷新」只能检验首次加载，换页 / 重挂载用 `__arm()` 检验。
- 数据晚到用 `?delay=800-1500`（R1 的 demo 延迟）各看一次：余辉在回答落定后出现，不在点击时。
- 用 `document.getAnimations()` 和画布 `toDataURL()` 逐帧比对记录：余辉的持续时间、磷光 ≤ `DUR.phosphor`、补间 `DUR.base`、跑马灯两次绘制间隔 ≥ 66ms、uptime 闪的持续时间。结果写 `evidence/oN-precheck/INDEX.md`（截图 / GIF 不入库）。

### 10.3 prod 抽检（规则 A，合并后立刻）

- 每个子项的 N 和条目写在计划里，结论写 `evidence/step_NN_audit.md`，同时填 `audit_matrix.md`（表 / 里 列；手机列一律「—」，并在 O1 抽检里加一条手机外壳没有任何新东西的检查）。
- prod 每 5 分钟轮询一次，数据只在真的采集之后才变。抽检**不写任何东西**：用 §10.2 的 `data-bump.js` 在页面里改写 GET 回答、触发重取。写入防护全程开着，结束时 `__writes()` 必须为 0（prefs 的读写除外）；`__diag()` 不为 0 时把被拦下的报错内容写进 audit。
- 可选的自然观察：此刻 开着放 ≥ 20 分钟（Mac 的采集是 15 分钟一档，记忆「Harvest tiered schedule」），记录自然轮询时是否出现余辉。不挡结论。
- 切语言 / 世界 / 动效开关的条目按 R1 的偏好保护：开始 GET 存 before，结束 PUT 原对象、GET 比对为空。`?degrade=N` 写进本机 `localStorage`，结束用 `?degrade=`（空值）删掉并确认 `localStorage.getItem("wl-degrade") === null`。
- 每次合并后先等「Workers Builds」check run 出现并成功，再抽检（RETROSPECTIVE 第 2a 轮「Workers Builds 连续两次不触发」）。

### 10.4 Win11（可选，只看流畅度）

`WIN11-RUNBOOK.md` 每个子项追加一节 `## O1（可选，只看流畅度）`…`## O4（可选，只看流畅度）`，格式同 §N1–§N6。用户 11/15 接受 Win11 卡顿，所以这些节**不挡**任何子项的 done，也不产出阈值；只记 smooth / janky。prod 上用同一段 `data-bump.js`。结果 `evidence/win11/oN_results.md`。

## 11. 约束（不变）

- 关闭动效（系统或设置）时一律直接切换：桌面经 `reduced()`。
- R1 §11 全部：`busy` 锁、浮层 `data-ov` 状态机、`led/registry` slots 不改语义。
- 不加新的设置项：仍然只有 速度 / 表⇄里 / 动效（规格「已定」1）。
- prod 抽检不写计划，也不写任何别的数据（用户 11/12 决定，本轮扩大到「只 GET，prefs 除外」）。
- 10/13 的否决：余辉不加光晕、不放大。

## 12. 拆分

每个子项独立上线，各带独立 review、合并前检查、分支 CI、prod 抽检、Win11 一节（可选）。串行 O1 → O4，每个都从合并后的 main 开 worktree `motion-oN`。

| 子项 | 内容 | 依赖 | 理由 |
|---|---|---|---|
| O1 | RF2 + RF3 的 LED 部分：令牌（`DUR.glow`、`DUR.phosphor`、`LIMIT.landed`）、`led/glow.ts`、`api/dataChange.ts`（含 S1–S3、自己的写入、`answerJustSkipped`）、board 余辉 + 磷光、`<Led>` 判定、表 下划线、`test/setup.ts` 全局 `wl-degrade=0` | — | 判定是本轮风险最高的一块（全局监听 query cache，排除条件多），单独审 |
| O2 | RF1：此刻 运行图、月历的逐条补间 | O1（`led/ease.ts` 的 `bezier`、`answerJustSkipped`） | 与 O1 改的是不同的文件（`pages/now/*`），审阅只面对画布补间 |
| O3 | MQ3：`ui/marquee.ts`、board 常驻滚动 + 15fps、`<Led clip>` 接线、`marqueeResync` | O1 之后（都改 `led/board.ts`、`ui/Led.tsx`，并行会冲突） | 影响面最广（65 处），单独上线、单独抽检 |
| O4 | HU1：此刻 uptime 板 | O1（`led/glow.ts`、`DUR.glow`、`answerJustSkipped`） | 新显示，独立 |

与建议拆分的差别：
- **RF3 拆成 O1 + O2**：建议的 O1 把判定 / 余辉 / 磷光 / 两张画布的补间放在一起，审阅要同时面对 query cache、LED 点阵和画布三层。RETROSPECTIVE「子项按顺序做，审阅只面对一层新东西」。补间只用判定的一个出口（`answerJustSkipped`），其余只看覆盖度，可以单独上线。
- **去掉「O4 剩余直接修 + LOW」**：§8 证明直接修全部已关；LOW 归 O1。原 O3 HU1 顺延为 O4。

收尾：RETROSPECTIVE.md 追加「第 2b 轮转正（O1–O4）」一节（规则 C）。

## 13. 用户已定（11/16）

r1 的两个未决问题和 critic r1 提的一个，用户 11/16 已定，不再是未决：

1. **余辉曲线 = A**：`DUR.glow` 2000，`GLOW_EASE = EASE.inOut`。按 16 级计算：400ms 内保持满亮，1000ms 时提亮量 50%，约 1.4s 降到 12.5%，2s 归零（对照 `EASE.out`：200ms 63%、400ms 38%、600ms 19%，约 660ms 后几乎看不出）。
2. **余辉范围 = A**：所有轮询的桌面页（§4.1），预计有会话在跑时每页每小时约亮 4 次。
3. **自己的写入不亮**，包括写入后 `onSettled` / `invalidateAll` 重取回来的、服务器重算的视图（§4.2「自己的写入不亮」）。

本文没有剩下的未决问题。

## 14. r2 修改对照（critic r1：`evidence/r2b-design-review-r1.md`）

| 编号 | 改了什么 |
|---|---|
| MAJOR 1 错开起点失效 | §6.2：`Board` 记住 `autoHold`，`auto` 时 `set()` 设 `hold = autoHold; started = true`；§10.1 O3 加两条测试；计划 Task 56–57 跟改，预检从 `location.reload()` 计时 |
| MAJOR 2 表 墨字循环停不下来 | §6.3：放得下的项闲置、不算 `more`；`marqueeTouch` 唤醒并在换字时复位；§6.5 接口加 `marqueeTouch`；§10.1 加三条测试 |
| MAJOR 3 S1 的 `error` 规则 | §4.2：三种标记都只被非 manual 的 `success` 消费；S1 改写为「给不会重取的查询放标记」；测试改为 `a failed language refetch keeps its mark…`；计划 Task 52 的变异 (b) 改为「`error` 也消费标记」 |
| MAJOR 4 自己的写入会亮 | 用户定不亮。§4.2「自己的写入不亮」：写入窗口（非 GET 请求 + pending mutation + `LIMIT.landed` 尾巴，含已在取的查询）、`ownRefetch`（6 处调用，全部列出）、`meta.ownEcho`（编排页）；六条测试；§4.5 加一行 |
| MAJOR 5 重挂载的迟到回答触发闪 / 补间 | §4.2 新增 `answerJustSkipped()`；§5.2、§5.3、§7 在补间 / 闪之前问它；§10.1 O2、O4 各加「用不同数据重挂载」的测试 |
| MAJOR 6 换页排除是空测 | §10.2 `data-bump.js` 加 `__arm()`；计划里换页 / 重挂载的预检和抽检都改为 `__arm()` → 换页 → 回来，再 `__bump()` 作正对照 |
| MAJOR 7 「最多 6 次跨档」不成立 | §10.2 加 `__tier()`（一次必跨档，第 4 档向下跨）；`__bump()` 不再承担跨档；计划 Task 48、54、55 跟改 |
| MINOR 1 grep 误命中 InlineEdit | §6.1 的命令加 `grep -v components/InlineEdit.tsx`，写明排除理由；计划 Task 58 用同一命令 |
| MINOR 2 15fps 条件不一致 | §6.4：限帧条件加 `!glowCells && !phos`；hold 期间不重画；§10.1 加测试；计划 Task 56 跟改 |
| MINOR 3 S2 措辞 | §4.2 S2：改为「计划写入成功后的写透（`onSuccess`），不是乐观写入」 |
| MINOR 4 `SetOpts.glow` 与 `BoardOpts.glow` 同名 | 改名 `SetOpts.fresh`（§4.3、§4.5、§4.7） |
| MINOR 5 扫描清单 | §2：`FILES` 加 `src/ui/changeMark.ts`；写明 `led/board.ts` 不在扫描范围以及原因，改由 review 核对（计划 Review Focus 8） |
| MINOR 6 §13 数字与默认值 | inOut 1000ms 改为 50%；默认值问题随用户 11/16 的决定消失（§13） |
| MINOR 7 data-bump 小问题 | §10.2：`__diag()` 单独计数；粘贴后等到第一份时间线回答再 bump；没有目标时报错 |
| MINOR 8 CI 降级级别 | §10.1：`test/setup.ts` 全局 `beforeEach` 设 `wl-degrade=0`；CI 行号改为 `app` job（`ci.yml:94`）；不再写「4 核」 |
| MINOR 9 Task 48 Done 写三项 | 计划 Task 48 的 Done 改为 6 项（加 `__arm` / `__tier` 后 8 项） |
| MINOR 10 §4.1 漏两处轮询 | §4.1 加编排页轮询（`ownEcho`，不亮）与下载后重读（`ownRefetch`，不亮）两行 |
| MINOR 11 零宽板常驻滚 | §6.2：`overflows()` 加 `nx > 0`；§10.1 加测试 |
| MINOR 12 表 换字后滚动位置 | §6.3：换字时 `x = 0`、`scrollLeft = 0`、`hold = autoHold` |
| MINOR 13 手机外壳要重新粘贴 | §10.2 写明；计划 Task 52 抽检 #7 加「重新粘贴」 |
| r2-M1 `__arm()` 绕道计划页是空测 | §10.2 第 5 条：一律绕道说明页 `#/v2/usage`（不读数据，先在 Network 确认），停留 < gcTime；经计划页那一趟只检验计划页自己的板子；计划 Task 48 #5、51 #3、52 #3、54 #4、55 #6、59 #5、60 #4 跟改 |
| r2-M2 表 闲置墨字缺唤醒、被硬切 | §6.3：`document.fonts` 的 `loadingdone` 全部唤醒；`MutationObserver` 加 `data-font`；`swap` 的动画 `finished` 后再 `marqueeTouch`；闲置项恢复省略号；计划 Task 57 加两条测试与一条预检 |
| r2-m1 `wl-degrade` 被 `localStorage.clear()` 冲掉 | §10.1：改为在 `setup.ts` 的 `beforeEach` 桩 `navigator.hardwareConcurrency = 8`，不设键（设键还会让 `perf.test.ts:23-26` 变红）；`perf.test.ts` 的 `cores()` 自己覆盖；计划 Task 48 Step 3 跟改 |
| r2-m2 `write` 标记留到下一次成功 | **不采用**「`error` 消费 `write` 标记」：那会让用户自己的写入在下一次轮询时亮（r1 MAJOR 3 的同形问题）。保留标记、接受少亮一次，§4.2 写明，加测试 |
| r2-m3 长时间的写入让窗口一直开着 | 接受，§4.2「代价（接受）」写明 |
| r2-m4 `__tier()` 清晨放不下 | §10.2 第 6 条：往上放不下就往下跨；合成区间可拆段；m = 0 只需 10 分钟，05:10 之前抛错 |
| r2-m5 `.refetch()` 重试漏了 | §4.2 `ownRefetch` 表加 10 行（3 个重试键、5 个页面 hook 的定义处、`RangeXlsx.tsx:106`），grep 命令补上 `.refetch()` |

| r3-m1/m2 | `.refetch()` 表改为回调定义行并列全 `refetchTimeline` / `refetchDownloads` / `refetchReviews`；Task 49 Done 计数 16 → 21（主会话按 critic Round 3 修，APPROVE） |
