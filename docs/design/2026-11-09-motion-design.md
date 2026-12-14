# 动效系统 v3 设计书（桌面第 1 轮）

本文取代 `2026-10-05-ui-redesign-design.md` §6（动效系统）。
- 来源：盘点 `docs/projects/2026-11-09-motion/evidence/motion-inventory.md`（下文 §I-n）、实验室规格 `lab-round1-spec.md`、用户评估 `evidence/lab1-verdict.md`。
- 实验室代码在分支 `motion`（`web/src/motion/lab.ts`、`web/demo/lab/`），只作参考，不进 main。
- 修订 r2：吸收独立审阅（critic，结论 REVISE）与用户 2026-11-09 的四个决定。审阅全文要点见 `evidence/design-review-r1.md`。

## 1. 已定

| 时刻 | 选定 | 来源 |
|---|---|---|
| 基础 | T1 统一令牌 | 用户未反对，默认保留 |
| 页面切换 | P2 方向滑移 | 用户选 |
| 语言切换 | L3 涟漪换字 | 用户选 |
| 表 ⇄ 里 | W3 墨聚合·全量 + W1 快扫，设置可选 | 用户选；用户自己用 W3，Win11 卡再换 W1 |
| 页内换内容 | S2 替换 + 方向 | 用户选 |
| 设置 | 精选默认 + 少量旋钮 | 用户选 |
| 生产网络补丁 | 意图保留到查询落定；开场错开缩到 ≤180ms | 用户同意（设计 r1 追加项） |
| 抽屉 / 浮层里的板 | 改成短入场，不再 1.15s 启辉 | 用户选 |
| 纯 DOM 文字随语言淡化 | **本轮不做**，归第 2 轮 | 用户选 |
| 盘点里剩余约 12 处瞬变 | 本轮加子项 M6 做掉 | 用户选 |

## 2. 令牌

唯一来源 `web/src/motion/tokens.ts`；CSS 变量在 `html.v2` 与 `html.m` 下各定义一次，数值相同。

| 令牌 | 值 | 用途 |
|---|---|---|
| `DUR.tap` / `--d-tap` | 120ms | hover、选中、按下、Tip 位移、弹层出场 |
| `DUR.quick` / `--d-quick` | 180ms | 离开、幽灵淡出、页面滑出 |
| `DUR.base` / `--d-base` | 260ms | 进入、FLIP、补间、替换入场、表的浮层关闭 |
| `DUR.enter` / `--d-enter` | 220ms | 浮层 / toast 进入（保持现值，只换曲线） |
| `DUR.slow` / `--d-slow` | 420ms | 里的浮层关闭 |
| `DUR.scene` | 900ms | 统计视图首绘 reveal |
| `EASE.out` / `--ease-out` | cubic-bezier(.23,1,.32,1) | 进入、补间 |
| `EASE.in` / `--ease-in` | cubic-bezier(.55,0,1,.45) | 离开 |
| `EASE.inOut` / `--ease-io` | cubic-bezier(.65,0,.35,1) | 位移、扫过 |
| `EASE.spring` / `--spring` | cubic-bezier(.34,1.36,.64,1) | 只用于开关旋钮、dock 升起 |
| `STAGGER` | 24ms / 名次，上限 180ms | 一批元素按可见区位置名次错开（`rankDelay`，同一帧批量量） |

规则：
- 动画时长一律经 `d(ms)` = `ms / speed`。CSS 时长随速度：`V2App` 在 speed 变化时把 `--d-*` 写到 `<html>` 上。
- `tokens.ts` 不 import 任何模块。速度经 `setSpeedSource` 注入，「是否减少动效」经 `setReducedSource` 注入（§8）。原因：手机边界测试禁止手机可达代码碰到 `led|world|ink|styles`（放行 `world/store.ts`、`styles/ov.css`），新 motion 模块也不得 import `world/transitions`。
- **裸字面量检查**：
  - 测试对固定文件清单做正则扫描：`styles/v2.css`、`styles/ov.css`、`m/styles/m.css`、`ui/ov/presence.ts`、`motion/*.ts`、`chart/useCanvas.ts`。
  - 被扫到的 transition / animation 时长与 cubic-bezier 必须是令牌，或带行内标记 `/* motion-exempt: 原因 */`。
- **豁免**（标记 motion-exempt，不改值）：
  - LED fx 时长表 `led/fx.ts`（roll 460、flicker 1150、morph 1000）。
  - `ink/fx.ts` 各 fx 时长。
  - 表⇄里 W1 820ms、W3 点飞行 1300ms 与圆形揭开 640ms。
  - dock 沉 .28s、提示条 .3s、世界开关 .25s。
  - 场景板 25s / 600 / 300。
  - 计划 8s 翻转、toast 5s。
  - 里 红灯 1.1s 闪、手机光标闪。

## 3. 统一的交互状态（T1 转正）

实验室里由 panel 注入的覆盖样式，转成 `v2.css` / `ov.css` / `m.css` 的正式规则。§I-6 那批 .12 / .15 / .16 / .18 / .2s 改成令牌。只改时长和曲线，不改视觉。

- hover / 选中 / 按下：`var(--d-tap) var(--ease-out)`，dock 内外一致（§I-5-10）。
- 补齐离开过渡：
  - 表里联动 hover 的离开（§I-5-1）。
  - `.sel::after` 内框。
  - Listbox 箭头旋转。
- 弹层出场：Listbox / DatePanel 关闭时，克隆最后一帧淡出 `--d-tap`。
  - 克隆要带画布位图、`inert` + `aria-hidden`，子元素 `animation:none`。
  - 原元素照常卸载，不动 presence 状态机与 layer 栈。
- Tip：已显示时（或刚隐藏 `--d-tap` 内）left / top 以 `--d-tap` 滑动；首次显示不滑。ECharts tooltip 的 `transitionDuration` 与曲线同步改成同值（§I-5-4）。
- 浮层：
  - 入场 `--d-enter --ease-out`。
  - 关闭保持 表 260 / 里 420：`presence.ts` 的 EXIT 常量与 CSS 同步。手机共用 presence 与 ov.css，随之一起变。
  - 手机 Sheet 遮罩改为跟随面板时长（§I-5-9 的 bug，顺手修）。
- Q 眯眼 blur 用 `--d-base`。

## 4. 共用原语（M1 提供，M2–M6 用）

- **`settle(opts)`：查询落定信号**
  - 只数作用范围内的查询：排除 `PREFS_KEY`、`machineRuns`、`compose`，以及 PolishMark 的全量 invalidate 窗口不额外处理（有上限兜底）。
  - 起算：从触发起至少 `minMs`（900，实验室值）。
  - 武装（arm）：观察到范围内 `isFetching > 0` 之后才算武装。触发时查询往往还没发出，此刻的 0 不算落定。
  - 结束：武装后回到 0，再留 1 帧（rAF），因为 Led 在字体 promise 之后才读意图，要晚一拍。
  - 上限：`capMs` 3000。
  - 语言第二波沿用实验室的 `notPrefs` 范围，arm 点在 `useApiLang` invalidate 之后。
- **替换入场 `swapIn(el, world, dir)`**：按世界和方向分。

  | | dir≠0 | dir=0 |
  |---|---|---|
  | 里 | 板直接画好，整块 canvas 横滑 dir×16px + 淡入 | 从空白 roll |
  | 表 | 墨字横滑 dir×16px + 淡入 | 墨字上浮 4px + 淡入 |

  - 时长 `DUR.base` `EASE.out`，加 `rankDelay`。
- **短入场（挂载的默认）**：页面切换、意图之外新挂载的 Led，一律用 `swapIn(dir=0)`，包括：
  - 抽屉、浮层、Tip / toast 里的里 `<Lit>`
  - 「更新中」状态
  - 未接 FLIP 的列表新增行

  1.15s 全暗启辉只在 §5 的应用开场播。

## 5. 页面切换（P2 方向滑移）

- **触发**：以 Shell 观察到 `route.page` 变化为准，任何来源都算：
  - dock
  - 週報 → 时间线未关联（`ReportPage.tsx:256`）
  - 抽屉内跨页链接（`DayDrawer.tsx:179`、`TaskDrawer.tsx:373`、`SessionDrawer.tsx:190`）
  - 编排页返回（`ComposePage.tsx:52`）
  - `NoteForm.tsx:150`
  - 浏览器前进 / 后退

  这些入口改为统一走 `navigate(to)`，内部做离场。
- **方向**：`dir = sign(index(新页) − index(旧页))`，顺序 = `V2_PAGES`。旧页未知时（直接打开、后退到未记录的页）dir=0，只淡入。
- **同页带参数导航**：不滑，直接切换。週報 ↔ 编排页虽同属 `report`，按页内换内容（§8）处理。
- **出**：`.v2-page`（不含页眉、dock）translateX(−dir × 24px) + opacity → 0，`DUR.quick` `EASE.in`。旧页淡出后保持隐藏，等新页挂载（`PAGE_MOUNTED`，上限 800ms）再滑入，避免懒加载页露出空白一帧。
- **入**：translateX(dir × 24px) → 0 + opacity，`DUR.base` `EASE.out`。
- **页眉标题**：按实验室 P2，走 data roll（不另做换字）。
- **页面入场窗口**：从新页挂载起，到 `settle` 结束为止。
  - 窗口内，滑入动画结束前挂载的 Led：随容器一起进，直接画好。判定按挂载时刻，不按绘制时刻。
  - 滑入结束后才挂载的（数据晚到）：`swapIn(dir=0)`。
- **画布**：随容器滑入；加载完才出现的画布（§I-5-6）按 `swapIn(dir=0)` 的表 / 里规则淡入。
- **应用开场**（首次打开，不是导航）：保留全暗启辉。
  - 里：flicker 不变，含其内部按行 0.1 的节拍。
  - 表：rise 的位置延迟改成 `rankDelay`（≤180ms，原来最长约 770ms）。

## 6. 语言切换（L3 涟漪换字）

- 圆心 = 点击的语言键中心（`motion.origin`）；每个文字单元的延迟 = 距离 / 视口对角线 × 600ms。
- 换字效果固定：里 = morph，表 = slide。
- **第一波**（界面文字）：立刻。
  - 包括：ui Led；表里的 `<Lit>`（改走墨字换字，只在语言变化时；其它文字变化保持原样）。
- **第二波**（数据文字）：
  - 非 ui Led 切换后保持旧文字，不画中间态。
  - `settle` 结束后从同一圆心再一波，延迟 × 0.5。
  - 每串只换一次（修 §I-5-7）。
- **纯 DOM 文字、画布文字、ECharts 标签**：本轮维持瞬换，第 2 轮再议。
- **保持期内再次切换**：先结束上一轮（放出、复原），再开新一轮。保留实验室复核 HIGH 项的修法和测试。
- **点当前语言**：不做任何事。
- **减少动效**：延迟为 0，不保持。

## 7. 表 ⇄ 里（W3 + W1）

`prefs.worldFx` 的取值：
- 客户端只写 `ink`（W3）与 `scan`（W1）。
- 服务端 zod 枚举**照收四个值**（`scan|ink|flip|print`）。原因：`parseStoredPrefs` 校验失败会把整份偏好重置为默认，收窄枚举也会让旧 bundle 的保存 400。
- `normalize.ts` 把 `flip` / `print` 读成 `scan`。
- 用户自己的设置在 M5 上线后改为 `ink`（经设置页）。

两种效果：
- **W1 快扫**（`scan`）：
  - View Transition，820ms `EASE.inOut`。
  - 扫描带拖 120px 渐隐尾巴：去表青 `#5fd4e0`，去里琥珀 `#ffb547`。
  - 前沿下方 40px 压暗带。
- **W3 墨聚合·全量**（`ink`）：
  - 真实页面以圆形 VT 从开关处揭开，**640ms**，包括图表、徽章、场景板、纯 DOM（修 §I-4）。
  - 点飞行画布只画点、不画纸 / 暗的圆底，**1300ms**；`inking` 在 u≥0.8 移除。
  - 没有 VT 支持时改走直接切换（旧 `ink()` 路径删除）。

两者共同：
- 进行中（`isWorldBusy()`）场景板跳过自己的 300ms 交叉。
- ECharts 在 VT 回调里完成重建，最多等 300ms，快照里已是新主题。
- `busy` 锁不变。VT 被跳过或同步抛错时，class、`#wov`、暗板一定复原：`start.call` 放进 try，finally 里先 `await updateCallbackDone` 再补播。
- 删除 `flip` / `print`。

## 8. 页内换内容（S2）

**意图**：显式调用 `swapIntent(dir)`，不是所有 `replaceHash`；抽屉开关不产生意图。
- 触发点：
  - 时间线：周 ‹ ›、本周、图上选日、未关联、已隐藏、清除目录。
  - 案件：状态筛选、全部。
  - 週報：tab、周 ‹ ›、週報 ↔ 编排页。
  - 计划：日 ‹ ›。
  - 统计：范围、‹ ›。
- 方向：‹ = −1，› = +1，其余 0。
- 寿命：`settle`（§4），每个意图带递增 id。

**替换入场**：意图期间挂载的 Led 走 `swapIn(el, world, dir)`。

**强制重挂载改为换字**：
- 计划状态 `key={status}`、时间表 dim 的 key 去掉。
- tier 变化重建的板带着原文字，后续变化走 data roll；文字未变时重排一次。

**FLIP**（`useLayoutFlip`）：
- 用在：DayList 行、案件列表、计划行、DayDrawer / ItemDrawer 列表、toast 栈。
- 移动：`DUR.base` `EASE.out`。
- 新增：`swapIn`。
- 移除：幽灵（含画布位图、`inert` + `aria-hidden`）淡出 `DUR.quick`，结束即删。
- 自身不产生意图，只消费当前意图：
  - 有意图时，新增行带方向。
  - 无意图时（保存后抽屉列表变化、5 分钟后台刷新带来新行），新增行走 `swapIn(dir=0)`。
- toast 栈只做移动，不出幽灵。

**画布幽灵**：
- `useCanvas` 增加 `dataDeps` 参数（draw 依赖中属于数据的那部分）。只有 `dataDeps` 变化、且存在当前意图、且该画布还没消费过这个意图 id 时，才做幽灵：
  - 旧位图向 −dir 平移 16px 并淡出。
  - 新图从 +dir 16px 滑入。
  - 时长 `DUR.base`。
- hover / 选中等状态变化永不触发幽灵（修实验室在寿命拉长后会暴露的 hover 幽灵）。

**ECharts**：
- 首帧 `animation:false`，保留统计 reveal。
- 后续更新：`animationDurationUpdate: DUR.base`、`cubicOut`。
- 系列按序号补 id。
- `replaceMerge` 取新旧顶层组件键的并集。

## 9. 剩余瞬变补齐（M6）

用上面的令牌与原语统一补上，不再单独做实验室：

| 项 | 做法 |
|---|---|
| PolishMark 润 / 原 弹出（§I-5-5） | 同弹层：进入 `--d-tap` 淡入，出场克隆淡出 |
| 已完成展开、TaskDrawer excluded 展开（§I-5-11） | 高度 + 透明度展开 `DUR.base`，收起 `DUR.quick`；行走 `swapIn(dir=0)` |
| InlineEdit 查看 ⇄ 编辑 | 交叉淡化 `DUR.tap`，尺寸不跳（容器先锁高） |
| 计划新增条目输入框瞬现瞬消 | 同展开 |
| 「更新中」状态突现突灭 | 进入 `swapIn`，离开淡出 `DUR.quick` |
| 场景板首帧（§I-5-12） | 首次绘制淡入 `DUR.base` |
| TaskBadge 空白 → 突现 | 图片到位后淡入 `DUR.tap` |
| 抽屉开着时换内容 | 内容区交叉：旧幽灵淡出 `DUR.quick`，新内容 `swapIn(dir=0)` |
| DatePanel 月份 ‹ › | 日格按方向 `swapIn`（用 dir） |
| 此刻 每分钟 / 5 分钟刷新时画布重画 | 不做幽灵（无意图）；只对数据变化的条做 `DUR.base` 透明度补间 —— 若实现成本高，降为 non-goal 并记录 |
| 设置页模块隐藏、统计视图排序 | FLIP（移动 + 幽灵） |
| 说明页章节跳转 | `scrollIntoView({behavior:"smooth"})`，减少动效时瞬跳 |

明确不做（non-goal，本轮与第 2 轮都不做）：
- 画布 hover 高亮与 ECharts 联动高亮的补间。它们是逐帧跟手的反馈，补间会显得拖。
- 时钟每秒跳动。

归第 2 轮：
- 手机端全部（路由、tab、主题、语言、翻日、统计骨架闪）。
- 纯 DOM / 画布 / ECharts 文字随语言的过渡。
- 像素字体到位后画布与 ECharts 的二次重画。
- 10/13 搁置清单里的新增显示（变化余辉、跑马灯、心跳线、uptime 条、磷光余辉）。

## 10. 设置（精选默认 + 少量旋钮）

设置页「动效」只留三项：
- **速度**：0.25 / 0.5 / 1 / 1.5，不变。
- **表 ⇄ 里**：快扫 / 墨聚合，带预览。
- **动效**：开 / 关。新字段 `prefs.anim: "on" | "off"`，默认 `on`。
  - 不叫 `motion`，避免与 `led/motion.ts` 的 `motion` 对象混淆。
  - 关 = 与系统「减少动态效果」同一路径：
    - `tokens.ts` 提供可注入的 `reduced()`，由 V2App / MobileApp 注入「系统设置 或 `anim==="off"`」。
    - 以下现有判断全部改为调用它：`led/motion.ts:22`、`m/motion.ts:2`、`ui/ov/presence.ts:9`、`pages/plan/flip.ts:15`。手机端 `m/motion.ts` 在 jsdom 下返回 true 的测试语义要保留。
    - `<html>` 加 class `rm`。`v2.css:136`、`m.css:204` 的一刀切规则同时匹配 `@media (prefers-reduced-motion:reduce)` 与 `html.rm`。
  - 手机端同样遵守这个开关（同一份偏好）。
  - 服务端：zod 加字段带默认；`server/src/routes/prefs.ts:26` 的 `keep` 列表加 `anim`。否则另一台机器上旧 bundle 的 tab 一保存，就会把 `off` 写回 `on`。加 server 测试。

去掉 `fx` / `ofx` 按触发选择的菜单与 FxPreview / InkPreview：
- 字段保留在类型与服务端 schema 里兼容旧数据，不再读取。
- 固定为：开场 里 flicker / 表 rise；数据 里 roll / 表 roll（只滚变了的字）；语言 里 morph / 表 slide。
- 删除其余 LED fx（scan、decode、flap、ripple）与墨字 fx（type、scan、fade、ripple、bleed）的实现。
  - `led/fx.ts` 里 `ignite` 不进生产（P2 选定后不再需要）。
  - 世界 W3 用的点配对 `pairSlots` 保留。
- 一并更新：
  - `i18n/strings.ts` 中 `fx.* / ofx.* / wfx.flip / wfx.print / settings.fx.*` 的三语键
  - `test/i18n.test.ts`、`test/led-fx.test.ts:47-49`、`test/led-compose.test.ts:55`、`test/FxPreview.test.tsx`、`test/SettingsPage.test.tsx:33`
  - demo seed
  - `docs/guide/usage.md:175-176`（#/usage 页直接渲染）

## 11. 约束（不变）

- 关闭动效（系统或设置）时一律直接切换。
- 时钟每秒跳不走动效。
- 世界切换 `busy` 锁、浮层 `data-ov` 状态机、`led/registry` slots 不改语义。
- 手机可达代码不得引用 `led|world|ink|styles`（放行 `world/store.ts`、`styles/ov.css`）。

## 12. 验证

**每个子项都带**：
- 独立 review（规则 D）。
- 上线后立即在 prod 抽检（规则 A），结论写 `evidence/step_NN_audit.md`，不过就修或回滚。
  - Workers Builds 推送即部署，没有预发环境。
  - 涉及「数据晚到」的子项（M2、M3、M4），上线前先在 demo 加人为延迟预检：demo fetch 层读 `?delay=800-1500`，只在 demo 构建里有。
- Win11 runbook 一步，由 Win11 端 Claude 拉取执行，结果写回仓库。

**自动测试**（每子项各自补）：
- 令牌文件清单扫描（§2）。
- `normalize`：flip / print → scan；缺 `anim` 时补 `on`。
- server：`keep` 含 `anim`；四值枚举照收。
- `settle`：未武装时不结束；武装后归零留一帧；上限。
- langVT：两轮切换；点当前语言无动作。
- 页面入场窗口：导航后不播 load fx；滑入后挂载的走 `swapIn`。
- 抽屉开关不产生意图。
- 画布幽灵：hover 重画不出幽灵；同一意图只消费一次。
- ECharts 补间：option 断言系列 id 与 `replaceMerge`。
- `anim=off` 走 reduced 路径，`<html>` 带 `rm`。
- W1 / W3 失败时 class 复原。
- 手机边界测试仍通过。

**Win11 不顺时的降级**：按设备运行时降级，不全局改代码。
- 条件：`hardwareConcurrency ≤ 4`，或首个世界切换实测掉帧。
- 顺序：W3 点数抽样减半 → 画布幽灵关闭 → FLIP 只做移动不出幽灵。
- 本轮只做 `hardwareConcurrency ≤ 4` 判定与 `?degrade=N` 持久覆盖（`localStorage.wl-degrade`）；「首个世界切换实测掉帧」的自动检测推迟到第 2 轮（计划 r2）。

## 13. 拆分

每个子项独立可上线，各自带 review、抽检、Win11 一步。

| 子项 | 内容 | 依赖 |
|---|---|---|
| M1 | 令牌 + T1 转正 + `settle` / `swapIn` / `rankDelay` 原语 + 短入场默认（抽屉等不再 1.15s）+ `prefs.anim` 与 `reduced()` 统一 + 设置精简（删 fx / ofx 菜单与多余 fx；表⇄里选项暂保持四个旧值） | — |
| M2 | 页面 P2 + 统一 `navigate` + 页面入场窗口 + 开场 rankDelay | M1 |
| M3 | 页内 S2：意图、FLIP、画布 `dataDeps` 幽灵、ECharts 补间、去强制 key | M1 |
| M4 | 语言 L3：两波、表 Lit 换字、保持与多轮 | M1 |
| M5 | 表⇄里 W1 / W3：删 flip / print / 旧 ink；设置项改为「快扫 / 墨聚合」、`normalize` 映射，与效果同一提交上线；用户设置改 `ink` | M1 |
| M6 | §9 剩余瞬变补齐 | M1、M3 |

收尾：RETROSPECTIVE.md（规则 C），以及第 2 轮（手机 + 新增显示）的实验室规格。
