# 动效系统 v3 第 2a 轮转正设计书（手机 + 桌面文字随语言）

本文是 `2026-11-09-motion-design.md`（第 1 轮，下文「R1 §n」）的续篇，不取代它。R1 的令牌、`settle`、意图、`swapIn`、FLIP、L3 涟漪、`reduced()` 全部沿用。
- 来源：实验室规格 `docs/projects/2026-11-09-motion/lab-round2-spec.md`（下文「规格 §组名」）、用户评估 `evidence/lab2a-verdict.md`。
- 实验室代码：worktree `.claude/worktrees/motion-lab2`，分支 `motion-lab2`，`git diff 6e4df47d..6d9960af -- web/`。该分支**永不合并**，转正是在新分支上按本文重写，不是 cherry-pick。
- 基线：实验室起点 6e4df47d 与 main f0eff237 在 `web/`、`server/` 下没有差异（`git diff --stat 6e4df47d HEAD -- web/ server/` 为空），所以下文的 main 行号与实验室起点一致。
- 行号写法：「main `文件:行`」指 main f0eff237，「lab `文件:行`」指 `git show 6d9960af:文件`。路径相对 `web/`。

## 1. 已定

2026-11-12，用户逐组选定（`evidence/lab2a-verdict.md`）：

| 组 | 留 | 弃 | 转正后的样子 |
|---|---|---|---|
| MR 换 tab | **MR2** 淡入 + 指示条 | MR1 方向滑移、MR3 共享外壳 VT | 页面只交叉淡化；tab 栏顶边 2px 指示条，宽为 tab 的 60%，从旧 tab 滑到新 tab |
| MT 明暗主题 | **MT1** 颜色过渡 | MT2 圆形揭开 | 切换时背景 / 文字 / 边框色过渡一次 |
| ML 语言 | **ML2** 涟漪淡化 | ML1 两次淡化 | 界面文字从语言键起按涟漪淡化；数据文字等重取落定后再淡化一次，延迟 × 0.5 |
| MD 翻日 | **MD2** 跟手滑动（含 MD1 的按钮换入） | MD1 单独 | 滑动时内容跟手；‹ › 与滑动翻日都按方向换入；统计换范围按 dir 0 换入（表 淡入 + 上浮 4px，里 只淡入） |
| MP 按下 / 列表 | **MP2** 底色过渡 + Seg 滑块（含列表 FLIP、新增框展开、乐观勾） | MP1 单独 | 新增的按下底色是方形（不加圆角） |
| DL 桌面文字随语言 | **DL2** 涟漪淡化 + 等字体 | DL1 单独 | 纯 DOM / 画布 / ECharts 文字随 L3 涟漪淡化；里 的画布与 ECharts 等像素字体到位后只画一次 |

无条件转正（不是候选，MT0 / MD0 已包含）：
- 手机 Sheet 跟随主题变化。
- 手机 计划 / 时间线 / 统计 三处 keep-previous：未缓存的日期 / 范围不再闪骨架。

带过来的未决项，本文逐条给出处理：
- **R3 LOW**：fadeSwap 循环中途抛错时，已隐藏的容器停在 opacity 0（lab `src/m/lab.ts:150-159`）。处理见 §5.3。
- **R2-L3**：DL2 每次重画都快照画布（lab `src/chart/useCanvas.ts:72`）。处理见 §7.3。
- **L5**：ML 保持期间，同一页内的局部重绘（例如打开 Sheet）会提前露出新语言的字（lab `src/m/lab.ts:223-225` 的注释）。用户接受，转正时**不修**，记录在案。
- **R2 残留 LOW**：数据很快回来时，远处容器的界面文字淡化被截短（verdict 表 ML 行）。不修，记录在案。
- **手感复核**：MD2、MP2 转正上线后，在 iPhone 真机上看一次（§9.4）。

## 2. 令牌

继续以 `src/motion/tokens.ts` 为唯一来源。时长只用 `DUR` / `EASE` / `STAGGER` / `SETTLE`。

本轮新增一个令牌对象，放实验室里散落的两个等待上限：

```ts
// src/motion/tokens.ts（新增，不 import 任何模块，main tokens.ts:1-3 的约束不变）
/** Waits that end a motion if nothing happens: not animation lengths, so not speed-scaled. */
export const LIMIT = {
  commit: 1000,      // 一轮淡化等 DOM 变化的上限；以及「点了语言键之后，lang effect 必须在这段时间内跟上」
  optimistic: 5000,  // 计划行乐观勾等数据变化的上限（写入失败 / 被丢弃时勾退回）
} as const;
```

| 实验室里的字面量 | 转正后 |
|---|---|
| `FADE_CAP_MS = 1000`（lab `src/m/lab.ts:145`） | `LIMIT.commit` |
| `INTENT_MS = 3000`（lab `src/m/lab.ts:246`） | `SETTLE.cap`（同值，含义都是「意图最多活多久」） |
| `OPT_MS = 5000`（lab `src/m/pages/PlanRow.tsx:10`） | `LIMIT.optimistic` |
| `d(SETTLE.cap) * 2`（lab `src/motion/langFade.ts:91`） | 保留原式，不进 `LIMIT`：这个兜底必须晚于语言保持自己的上限，而保持的上限随速度缩放（0.25× 时为 12000ms），固定值会在保持结束前误触发 |
| `MR_VT_CAP_MS = 400`（lab `src/m/lab.ts:88`） | 删除（MR3 落选） |
| MD2 跟手上限 `MAX = 48`（lab `src/m/lab.ts:272`） | 保留为模块常量 `DRAG_MAX_PX = 48`：它是距离，不是时长 |

裸字面量扫描（main `test/motion/tokens.test.ts:5-6`）的文件清单加上新目录 `src/m/anim/*.ts`（§3），以及本轮新写计时代码的四个手机文件：`src/m/theme.ts`、`src/m/ui/TabBar.tsx`、`src/m/ui/Seg.tsx`、`src/m/pages/PlanRow.tsx`。`src/motion/langFade.ts` 在 `src/motion/` 下，已被扫描。豁免计数保持 11（main `test/motion/tokens.test.ts:28`）：本轮所有 CSS 都写 `var(--d-*)` / `var(--ease-*)`，不新增豁免。

## 3. 手机边界与新模块

**边界**（R1 §11 不变）：手机可达代码不得引用 `led|world|ink|styles`，放行 `world/store.ts`、`styles/ov.css`（main `test/m/boundary.test.ts:37`）；`src/m` 下不得 import `ui/Led` / `ui/LedLines`（main `test/m/no-led.test.ts:18-20`）。每个子项的全量测试都跑这两个文件。

**新目录 `src/m/anim/`**：实验室的 `src/m/lab.ts`（lab 322 行）拆成按用途的几个文件，只留胜出候选：

| 文件 | 内容 | 来自 lab | 首个使用者 |
|---|---|---|---|
| `m/anim/ghost.ts` | `ghostOf(el)`：原位的惰性副本，带上边框宽度与 input 值（实验室 review L6 的修法） | `src/m/lab.ts:23-36` | N2 |
| `m/anim/page.ts` | 换页交叉淡化 `pageLeave` / `pageEnter`，指示条位置计算 | `src/m/lab.ts:41-81`（只留 MR2 分支） | N2 |
| `m/anim/lang.ts` | ML2：`fadeSwap`、界面文字一波、数据文字保持与放出 | `src/m/lab.ts:136-241`（只留 ML2） | N3 |
| `m/anim/day.ts` | MD：换日意图、`useDaySwap`、跟手 `dragMove` / `dragEnd` | `src/m/lab.ts:243-289` | N4 |

- `m/anim/*` 只能 import：`../../motion/*`（纯 DOM 原语与令牌）、`../motion`（`reducedMotion`）、`../../api/useApiLang`（`notPrefs`，只有 `lang.ts` 用）、`react`、`@tanstack/react-query`。理由：R1 规定 `src/motion/*` 只 import `route.ts`、`motion/*` 和裸包，而数据保持要用 `notPrefs`（main `src/api/useApiLang.ts:8`），所以它放在 `m/` 下，不放进 `motion/`。
- 判断「能不能动」有两个函数，不能混用：
  - `src/m/` 下的代码（含 `m/anim/*`）用 `m/motion.ts` 的 `reducedMotion()`（main `src/m/motion.ts:5`）：系统设置、`prefs.anim === "off"` 都命中，jsdom 下（没有 `matchMedia`）恒为 true。所以手机现有测试看到的都是最终状态。
  - 被调用的 `src/motion/*` 原语（`swapIn`、`useLayoutFlip`、`useExpand`、`ghost`）自己判断的是 `motion/tokens.ts` 的 `reduced()`（main `src/motion/tokens.ts:26`），jsdom 下为 false（main `:22`：没有 `matchMedia` 时 `osReduced()` 返回 false）。所以一个原语只要拿到 `animate` 就会动；手机代码要先用 `reducedMotion()` 挡住，再调原语。
- **测试环境**：新文件 `test/m/anim-env.ts` 导出 `installAnim()` / `uninstallAnim()`，N2–N4 的动效测试统一用它，不在各文件里手写桩：
  - `installAnim()`：`vi.stubGlobal("matchMedia", …matches:false…)`；若原型上没有 `animate`，装一个返回假 `Animation` 的桩（带 `finished` Promise、`finish()`、`cancel()`、`effect`），并记下原值。没有 `cancel()` 的桩会在 `useExpand` 中途取消时抛错（main `src/motion/expand.ts:31`）。
  - `installAnim()` 把 `matchMedia` 桩成 `matches:false`，所以 `systemDark()`（main `src/m/theme.ts:13`）回答浅色。主题相关测试要显式设主题选择，不靠系统。
  - `uninstallAnim()`（`afterEach` 里调）：恢复原型上的 `animate`（原来没有就 `delete`），`vi.unstubAllGlobals()`。lab 的 `test/m/lab-flush.test.ts:12-13` 装了桩不复原，会泄漏到同一进程的后续测试，转正不照抄。
- 每个文件的模块级状态（上一个 tab、淡化中的动画集合、数据保持队列、换日意图、Seg 上次位置）都导出 `__reset*ForTests()`，和状态同一个提交加。
  - **调用位置**：`test/setup.ts` 的 `afterEach`（main `test/setup.ts:25`，`__resetLedForTests()` 在 `:35`，每个测试**之后**）里用 `await import()` 懒加载调用，**不**放进 `src/led/testing.ts`。原因：`setup.ts` 静态 import `led/testing`，若 `led/testing` 再 import `m/anim/*` 或 `motion/langFade`，这些模块会在测试文件的 `vi.mock` 生效之前被加载，mock 失效。`setup.ts:39-41` 对 `badge/cache` 已经记录并用了同样的懒加载办法。
  - 每个复位都写成可选调用 `m.__resetXForTests?.()`：懒加载的 `import()` 在测试文件里拿到的是 `vi.mock` 的替身，替身可能没有复位函数（例如 `dl-useCanvas.test.tsx` mock 了 `motion/langFade`、`led/fonts`），直接调用会抛 TypeError。被 mock 的模块没有真状态，跳过即可。

**`lab` 对象与 `?lab=1`**：main 上没有这些东西，转正分支也不得引入。每个子项的合并前检查跑一次：

```bash
grep -rnE "motion/lab|\blab\.(mr|mt|ml|md|mp|dl|speed)\b|\blab(Lang|Page|Theme|Tab|Swipe|Seg|Mark|Swap)|useLabSwap|NO_REF|\blab-(ind|thumb|has-thumb|vt|mr|mt|ml|md|mp|dl)|wl-lab|__labForget|/lab\b" web/src web/test web/demo
```

必须没有输出。（`m-lab`、`label` 不会被匹配到：上面的模式都要求 `lab` 后面跟具体的组名或前缀。）这条 grep 在 main f0eff237 上 0 处命中，在实验室 worktree 里 164 处，macOS 的 `grep -E` 支持 `\b`。

只查内容不够，实验室文件本身也不能存在：

```bash
test ! -e web/src/m/lab.ts && test ! -e web/src/motion/lab.ts && test ! -e web/demo/lab || echo STOP
```

新代码的注释引用本设计书的章节（例如「设计 §5.4」），不写「lab src/m/lab.ts:N」：实验室分支不合并，那些行号在 main 上没有意义。

## 4. MR2 换 tab + MT1 主题

### 4.1 MR2 页面交叉淡化

现状：`<main key={route.page}>` 直接重挂载（main `src/m/MobileApp.tsx:64`）；tab 只改 `aria-current` 的颜色（main `src/m/styles/m.css:153`）。

- **离开**：`<main>` 的 callback ref 在卸载时（元素还在布局里）调 `pageLeave(main, toTab)`：`ghostOf(main)` 原地做副本，副本 opacity 1 → 0，`d(DUR.quick)` `EASE.out`，结束删除。
  - 曲线用 `EASE.out`，不是 R1 表里「离开」的 `EASE.in`。用户看到并选中的是 out（lab `src/m/lab.ts:52`，MR2 分支），照搬。
- **进入**：`MobileApp` 的 `useLayoutEffect([route.page])` 调 `pageEnter(main, tab)`：新 `<main>` opacity 0 → 1，`d(DUR.quick)` `EASE.out`，`fill: "backwards"`。
- **只在 tab 变化时**：首次挂载（上一个 tab 未知）、同 tab 带参数导航（例如时间线换日）都不淡化。方向不再需要（MR1 落选），但 `lastTab` 仍要记，用来判断「是不是换了 tab」。
- **`lastTab` 不跨外壳**：它是 `m/anim/page.ts` 的模块级变量。`MobileApp` 卸载（例如去桌面再回来）时调 `resetPageAnim()` 把它置回 −1，否则重新挂载后的第一页会被当成「换了 tab」，出现一次淡化和一个副本。
- **callback ref 要稳定**：`const mainEl = useCallback((el) => { mainRef.current = el; return el ? () => pageLeave(el, tab.current) : undefined; }, [])`；`tab.current` 在 render 里赋值（lab `src/m/MobileApp.tsx:41-47` 的写法）。ref 回调若每次 render 都是新函数，React 会在每次 render 时先调清理、再调新回调，每次 render 都会做一个副本。
- 屏幕上看到的：旧页的副本在原位淡出，同一时刻新页在它下面淡入，两者重叠 180ms；顶栏和 tab 栏不动。
- **（N2 review 补）副本固定在视口**：`pageLeave` 用 `ghostOf(main, { fixed: true })`，副本 `position:fixed` 在它的视口盒子上（top 可为负），不撑高文档；否则长页滚下去换到短 tab 时副本会在空白上淡出、之后滚动跳一下。淡出从页面当时的计算 opacity 开始（连换两次 tab 时上一页还在淡入）。`ghostOf` 默认仍是 absolute：N3 的文字副本要留在各自的滚动 / 裁剪容器里，只有 `pageLeave` 用 `fixed`。前提：`<main>` 的祖先（`html.m`、`body`、`#root`、`.m-app`）没有 transform / filter / contain / will-change，否则 fixed 会相对那个祖先定位。

### 4.2 MR2 指示条

- **元素**：`TabBar` 自己渲染 `<span className="m-tab-ind" aria-hidden="true" />`，作为 `<nav className="m-tabs">` 的直接子元素（main `src/m/ui/TabBar.tsx:12`）。不再由脚本 `createElement` 插进 React 管理的节点（lab `src/m/lab.ts:74`）。
- **位置**：当前 tab 链接的盒子，左边 + 20% 宽，宽度 60%（lab `src/m/lab.ts:75`）。`TabBar` 的 `useLayoutEffect([page])` 写 `left` / `width`；窗口 `resize` 时重算（实验室没处理，转正补上：转屏后指示条不能错位）。
- **滑动**：上一个 tab 存在且不同于当前：`transform: translateX(旧x − 新x) scaleX(旧w / 新w)` → `none`，`d(DUR.base)` `EASE.out`（lab `src/m/lab.ts:79-80`）。`TabBar` 在外壳里不随页面重挂载，上一个 tab 存在它自己的 `useRef` 里。
- **CSS**（`m.css`，tab 栏一节）：`html.m .m-tab-ind{position:absolute;top:0;height:2px;background:var(--tint);transform-origin:left center;pointer-events:none}`。tab 文字颜色仍然瞬换（MR1 的颜色过渡随 MR1 落选）。

### 4.3 MT1 颜色过渡

现状：主题经 `data-m-theme` 瞬换（main `src/m/MobileApp.tsx:44`）。

- `MobileApp` 的主题 effect 在**变化时**（不是首次）调 `themeChanged()`：给 `<html>` 加 `.m-theming`，`d(DUR.base)` 后移除（连续切换时重置计时）。
- CSS（`m.css`）：`html.m.m-theming,html.m.m-theming *{transition:background-color var(--d-base) var(--ease-io),color var(--d-base) var(--ease-io),border-color var(--d-base) var(--ease-io)!important}`（lab `web/demo/lab/panel.ts:108`，去掉 `.lab-mt*`）。平时不挂 transition。
- **和减少动效的关系**：
  - 这条规则与 `html.m.rm *{…!important}`（main `m.css:209`）的特异性相同（都是 0,2,1），谁在后面谁赢；比 `@media (prefers-reduced-motion)` 里的 `html.m *`（main `m.css:208`）更高。
  - 所以规则本身不能保证减少动效。保证来自 JS：`reducedMotion()` 为真时**从不加** `.m-theming`。另外把这条规则放在 `m.css:208-209` 两条之前，`rm` 再兜一层。
- 屏幕上看到的：点主题键后，背景、文字、分隔线在 260ms 内一起变到新主题。打开着的 Sheet 也跟着变（§4.4）。
- **已知、接受**：`.m-theming *` 的 `transition` 带 `!important`，在这 260ms 内会顶掉 Sheet 自己的 `transition:transform`（main `m.css:167`）。主题切换后 260ms 内关闭 Sheet，Sheet 会瞬间关掉而不是滑下。

### 4.4 Sheet 跟随主题（无条件）

现状：Sheet 挂载时读一次主题（main `src/m/ui/Sheet.tsx:13`），注释还写着「主题在模态打开时不会变」（main `Sheet.tsx:8`）。但系统切到深色（主题选「跟随系统」时）会在 Sheet 开着时发生。

- `m/theme.ts` 新增 `subscribeMTheme(on)`（`MutationObserver` 看 `<html>` 的 `data-m-theme`）和 `isMDark()`；`Sheet` 改为 `useSyncExternalStore(subscribeMTheme, isMDark, isMDark)`（lab `src/m/theme.ts:40-48`、lab `src/m/ui/Sheet.tsx:14`），注释同步改。
- 没有 `MutationObserver` 的环境返回空的退订函数。

## 5. ML2 语言

现状：手机语言全部纯 DOM 瞬换；`setLang` 不记圆心，也不保持（main `src/m/MobileApp.tsx:56`）；重取回来后数据文字再瞬换一次（main `src/api/useApiLang.ts:16-27`）。

### 5.1 圆心

- `TopBar` 的语言键改为 `setLang(next, e.currentTarget)`（main `src/m/ui/TopBar.tsx:21`）。`V2Ctx.setLang` 已经接受 `origin`（main `src/ui/context.tsx:12`），和桌面一样（main `src/V2App.tsx:107`）。
- 不再用 `querySelectorAll(".m-top>.m-bk")[1]` 按序号找键（lab `src/m/lab.ts:191`）。

### 5.2 界面文字一波

`MobileApp.setLang(l, origin)`：
1. `reducedMotion()` 或没有 `Element.prototype.animate`：直接改偏好，结束。
2. 否则 `setOrigin(origin 中心)`（main `src/motion/ripple.ts:6`），记下「刚点过语言键」的时刻，放出上一轮还在保持的数据（§5.4），然后 `fadeSwap(1, change)`。

`fadeSwap(k, change)`（lab `src/m/lab.ts:150-180`）：
- 先 `finish()` 上一轮所有还在跑的淡化动画。原因：涟漪延迟最长约 600ms，上一轮晚到的旧字副本不能盖在新字上（实验室 review M1 的修法）。
- 选出屏幕内的文字容器，选择器沿用 lab `src/m/lab.ts:138` 的 `TEXT`，改名 `FADE_TARGETS`。分三步，先读后写：
  1. **全部读**：过滤（屏外、副本、已透明的不要）、取 `getBoundingClientRect`、`getComputedStyle(el).borderTopWidth`、input 值，克隆节点。这一步不写 DOM。
  2. **一次放下**：一次 `placeGhosts(list)`（main `src/motion/ghost.ts:38`）放下全部副本。
  3. **全部写**：逐个先 `finish()` 容器上还在跑的动画（lab `src/m/lab.ts:157`），再记原 opacity、设 0。不先 finish，别的 opacity 动画（`pageEnter`、`fill: backwards` 的 `swapIn`、FLIP）会盖过内联的 0，副本和原文字叠在一起显示两层。
  - 实验室是逐个容器「读 rect → 插副本 → 写 opacity」交错进行（lab `src/m/lab.ts:152-159`），每个容器都触发一次布局。
- 调 `change()`。React 提交后的第一次 DOM 变化（`MutationObserver`，在提交之后、绘制之前）里逐个判定：
  - 先把**所有**容器的 opacity 复原，再逐个处理。
  - 文字变了：副本 1 → 0（`d(DUR.tap)`），原容器 0 → 1（`d(DUR.quick)`，延迟再加 `d(DUR.tap)`），两者都加 `rippleMs(el, k)` 的延迟（main `src/motion/ripple.ts:11`）。
  - 文字没变：立刻删副本，不闪。
  - 每个容器的 `animate` 放在各自的 `try` 里：抛错就删掉这个容器的副本，错误晚抛，继续处理下一个。
- `LIMIT.commit` 内没有任何 DOM 变化：照同样的方式判定一次（副本全部删掉）。

屏幕上看到的：点语言键的那一刻画面不变（副本盖着）；离键近的容器先淡出旧字、再淡入新字，远的晚一些，最远约 600ms。

### 5.3 R3 LOW：抛错时不留透明容器

实验室里，「做副本 → 设 opacity 0」在一个 `flatMap` 循环里（lab `src/m/lab.ts:152-159`）。中途任何一个 `ghostOf` 抛错，前面已经设为 0 的容器既没有副本，也不会被判定，就一直透明。

转正的要求（可观察）：
- **隐藏阶段**（读、放副本、写 opacity）任何一处抛错：所有已经隐藏的容器恢复原来的 opacity，已经放下的副本全部删除，`change()` **仍然执行**，错误用 `setTimeout(() => { throw e })` 晚一拍抛出（和 lab `src/m/lab.ts:229` 的 `labLangFlush` 一样，调用方不被打断）。
  - 屏幕上看到的：这一轮没有淡化，语言照常瞬换，没有任何容器消失。
- **判定阶段**某个容器的 `animate` 抛错：opacity 已经先全部复原（§5.2），这个容器的副本删掉，其余容器照常淡化，错误晚抛。
  - 屏幕上看到的：出错的那个容器直接是新字，别的照常淡化。
- **隐藏前先结束容器上的动画**（§5.2 第 3 步）：否则别的 opacity 动画盖过内联的 0，字叠两层。
- 测试三条：
  - 第二个容器的 `getBoundingClientRect` 抛错：第一个容器 opacity 复原、文档里没有 `[data-ghost]`、`change` 调用一次、错误晚抛。
  - 第二个容器的 `animate` 抛错：所有容器 opacity 复原、第二个容器没有副本残留、第一和第三个容器照常有淡化动画、错误晚抛。
  - 容器上有一个正在跑的 opacity 动画：副本放下时它已被 `finish()`，容器上没有还在跑的动画，内联 opacity 为 0。

### 5.4 数据文字一波：保持与放出

实验室做法（lab `src/m/lab.ts:203-241`）转正，只留 ML2：
- **开启**：`MobileApp` 的 `useLayoutEffect([lang])`，放在 `useApiLang(lang)` **之前**（这样保持在重取发出前就生效），调 `langHoldOpen(qc)`。只有「刚点过语言键」（`LIMIT.commit` 内）才开；首次加载、别的标签页改了偏好，都不开。
- **保持**：`notifyManager.setScheduler(cb => queue.push(cb))`。react-query 给组件的通知全部排队，新语言的回答不会自己渲染出来。
- **落定**：`setFetchingSource` 只数 `notPrefs` 范围的 `isFetching`；`settle({ scope: "lang", minMs: DUR.tap + DUR.quick, capMs: SETTLE.cap })`（main `src/motion/settle.ts:15`）。`minMs` 保证界面一波结束后数据一波才开始。另外订阅 query cache 的 `fetch` 事件来武装：页内的回答可能在两帧之间发出又结束，只看轮询会漏掉。
- **放出**：落定后 `fadeSwap(0.5, release)`：所有变了文字的容器在同一次提交里换成新字，按涟漪 × 0.5 淡化。`release()` 恢复 `defaultScheduler`，把排队的回调在一个任务里跑完；某个回调抛错不挡住其余的（晚抛）。

**scheduler 一定会还原**。`notifyManager` 是 react-query 的全局单例，漏还原会让之后所有查询都不再更新界面，所以每条路径都要还原：

| 路径 | 做法 | 来自 |
|---|---|---|
| 落定 | `fadeSwap(0.5, release)`，`finally release()` | lab `src/m/lab.ts:218-221` |
| 保持期内再点语言键 | 先 `release()`（上一轮的数据直接进），再做这一轮的界面一波 | lab `src/m/lab.ts:193-197`、`:207` |
| 换页（`hashchange`） | `langHoldFlush()`：数据一波立刻做 | lab `src/m/lab.ts:217` |
| 切主题 | `setTheme` 先 `langHoldFlush()` 再改主题；淡化抛错时主题照改，错误晚抛 | lab `src/m/lab.ts:226-229`、lab `src/m/MobileApp.tsx:66` |
| **`MobileApp` 卸载（新增）** | 卸载 effect 调 `langHoldRelease()`（导出的 `release`，不做淡化：外壳正在卸载，不再给它做副本） | 实验室没有；离开 `#/m/*`（例如点「桌面版」）时保持不能留着 |
| 没有保持时调用 | `langHoldRelease()` 什么都不做：不碰 `notifyManager` 的 scheduler，也不碰 `setFetchingSource`。否则卸载或测试复位会把别人装的 scheduler / fetching source 换掉 | lab `src/m/lab.ts:233`（`if (!q) return;`） |
| 测试之间（新增） | `__resetMLangForTests()` = `langHoldRelease()` + 清淡化动画集合，由 `test/setup.ts` 的 `afterEach` 懒加载调用（§3） | — |
| 上限 | `settle` 的 `capMs`（3000ms）一定结束 | main `src/motion/settle.ts` |

### 5.5 L5（接受，不修）

保持期间同一页内的重绘（例如打开 Sheet）会让该页读到观察者当前的结果，提前露出新字，不带淡化（lab `src/m/lab.ts:223-225` 注释）。用户接受。转正时把这条写进 `lang.ts` 的注释和 `audit_matrix.md` 的 N3 行备注。

同类情况：主题选「跟随系统」时，系统主题在保持期间变化不经过 `setTheme`，所以不会先放出数据一波；外壳重渲染时页面同样可能提前露出新字。按 L5 处理，接受。

## 6. MD2 翻日 + MP2 按下 / 列表

### 6.1 keep-previous（无条件，N1）

规格 §MD「直接修」的三处，按实验室的修法转正：

| 页 | 现状 | 转正 | 来自 lab |
|---|---|---|---|
| 计划 | `useDayPlan` 没有 placeholder（main `src/api/queries.ts:905-907`），新日期闪 `<Loading>`（main `src/m/pages/Plan.tsx:55`） | `useDayPlan` 加 `placeholderData: keepPreviousData`；页面 `stale = q.isPlaceholderData`：旧一天的内容留着、`inert`、副标题显示「更新中」（`tl.updating`）；`editItem` 在 stale 时为 null；占位是「未开始」（`null`）时显示骨架，不显示假的「未开始」 | `src/api/queries.ts:905-907`、`src/m/pages/Plan.tsx:39-42,77-86` |
| 时间线 | `ready` 要求 `!isPlaceholderData`（main `src/m/pages/Timeline.tsx:33,41`），白白丢掉 `useTimeline` 的 keepPreviousData | `ready = data !== undefined`；`shown` ref 记最后一个真正显示过的那一天；stale 时显示它（`inert`、「更新中」）；从没显示过就是骨架，不显示假的「这一天没有记录」 | `src/m/pages/Timeline.tsx:36-52` |
| 统计 | `ready` 要求所有周都已加载，`useQueries` 没有 placeholder（main `src/m/pages/Stats.tsx:26,34,40`） | `shown` ref 记最后一份完整的视图（范围、日期列、dashboard 一起，不混用新旧）；stale 时显示它，加「更新中」，两个分组 `inert` | `src/m/pages/Stats.tsx:40-58,69,83,97` |

- `useDayPlan` 只有一个调用者：main `src/m/pages/Plan.tsx:25`（`grep -rn "useDayPlan(" web/src`）。所以改共享的 hook 不影响桌面。若 N1 动工时出现第二个调用者，先停下评估。
- 这三处只是「不闪」，没有动画；动画在 N4 加。
- **错误路径**：新日期 / 范围的请求最终失败时，「更新中」被 ErrorState 取代，不能一直停在旧内容 + 「更新中」。react-query 的 placeholder 只在 pending 时出现，出错后 `data` 回到 `undefined`，三页现有的 `error && 无数据` 分支（main `src/m/pages/Plan.tsx:54`、`src/m/pages/Timeline.tsx:40`、`src/m/pages/Stats.tsx:39`）就会显示 ErrorState。计划、时间线各补一条测试钉住（lead 裁定）；若测试显示出错后仍保留着占位数据，页面改为先判断 `error`，再判断 stale。

### 6.2 MD 换入（MD1 部分，MD2 包含）

- **意图**：`m/anim/day.ts` 的 `daySwapIntent(dir)`。计划 / 时间线的 `go(d)`（main `src/m/pages/Plan.tsx:31`、`src/m/pages/Timeline.tsx:28`）在 `replaceHash` 之前调 `daySwapIntent(d)`；统计的范围 Seg 调 `daySwapIntent(0)`。意图最多活 `SETTLE.cap`。
- **`useDaySwap(ref, key, ready)`**（lab `src/m/lab.ts:257-268`）：页面对一个新的 `key`（日期 / 范围）第一次显示真数据（`ready` 且非 stale）时，如果有未过期的意图，内容行逐个 `rankDelay(el, ms => swapIn(el, world, dir, ms))`（main `src/motion/tokens.ts:40`、`src/motion/swap.ts:6`）。
  - `world` = `data-m-theme` 为 dark 时 `"ura"`，否则 `"omote"`。`swapIn` 是纯 WAAPI，手机可用。
  - 内容行 = 页面 stack 的子元素，去掉 `.m-daynav`、`.m-seg`、`.m-scrim`、`.m-sheet`、`input`、`[data-ghost]`；`.m-grp` 取它的子行（lab `src/m/lab.ts:250-255`）。
  - 首次显示、同一 key、意图过期：不动。意图用过就清。
- 屏幕上看到的：点 › 后，旧一天先留着（「更新中」）；新数据到了，各行从右边 16px 处淡入，自上而下错开，最多 180ms。点 ‹ 从左边进。统计换范围按 dir 0（main `src/motion/swap.ts:10,12`）：表 淡入 + 上浮 4px，里 只淡入；都不横移。

### 6.3 MD2 跟手

`useSwipe`（main `src/m/ui/swipe.ts:6-21`）加 `onTouchMove`，`onTouchEnd` 里先调 `dragEnd` 再调 `onSwipe`（lab `src/m/ui/swipe.ts:14-26`）：
- **跟手**：水平位移明显（|dx| ≥ 8 且 |dx| ≥ 1.5 × |dy|）之后，内容行 `style.transform = translateX(x)`，`x = 48 × tanh(dx / 144)`：有阻尼，最多 ±48px（lab `src/m/lab.ts:274-280`）。`reducedMotion()` 时不跟。
- **松手**（lab `src/m/lab.ts:281-289`）：
  - 没翻日：从 x 回到 0，`d(DUR.base)` `EASE.spring`。
  - 翻了日：从 x 回到 0，`d(DUR.base)` `EASE.out`；新一天的数据到了以后按 §6.2 换入。
  - 屏幕上看到的：没过阈值时内容弹回原位，稍有过冲；过了阈值时内容滑回原位，旧一天显示「更新中」，新一天到了再从手指的方向换入。
  - 「翻了日」按手势判定（`swipeOf` 认出了左右滑，lab `src/m/ui/swipe.ts:23-24`），不按日期是否真的变了。所以到日期边界（计划 today+7、时间线 today，`stepDay` 返回空）时：手势成立 → `EASE.out` 回位，没有换入，日期不变。这就是 verdict 表 MD 行的「到日期边界 ease-out 回位」，照此转正。
- 起点在 input / textarea / Sheet / 遮罩里的触摸不跟手（main `src/m/ui/swipe.ts:11` 已有的排除不变）。

### 6.4 MP2 按下底色（方形）

CSS 从 lab `web/demo/lab/panel.ts:112-114` 搬进 `m.css`，去掉 `.lab-mp*` 前缀：
- 有按下态的元素（`button.m-row`、`a.m-row`、`.m-bk`、`.m-arr`、`.m-btn`、`.m-status`、`.m-seg>button`、`.m-cols>button`）：`transition: background-color var(--d-quick) var(--ease-out)`；`:active` 时 `transition-duration: var(--d-tap)`。屏幕上看到的：按下时底色 120ms 淡入，松开 180ms 淡出。
- 原来没有按下底色的 `.m-bk`、`.m-arr`、`.m-btn:not(.pri)`、`.m-status`、`.m-cols>button` 新增 `:active{background-color:var(--press)}`。**不加圆角**（实验室 review L7 删掉了 8px 圆角，commit 7fc1037e）：`.m-bk`、`.m-arr`、`.m-status`、`.m-cols>button` 的底色是方形；`.m-btn` 保留它原有的 10px 圆角（main `m.css:113`），不另加。
- 行的 `:active` 底色本来就有（main `m.css:67`），只加过渡。

### 6.5 MP2 Seg 滑块

- **元素**：`Seg` 渲染 `<span className="m-seg-thumb" aria-hidden="true" />` 作为 `.m-seg` 的最后一个子元素（main `src/m/ui/Seg.tsx:4-6`），不再由脚本插入（lab `src/m/lab.ts:306`）。
- **位置**：`useLayoutEffect([index])` 把滑块放到选中按钮的 `offsetLeft/Top/Width/Height`。按钮是 `flex:1`（main `m.css:102`），容器宽度一变（转屏、窗口缩放）按钮就变宽，所以 Seg 组上挂一个 `ResizeObserver`（没有时退回 `window` 的 `resize`），尺寸变化时重新定位、不动画。上一次的位置按 `label` 记在模块级 `Map` 里：统计的 Seg 随 `key={range}` 重挂载（main `src/m/pages/Stats.tsx:56`），也能从旧段滑过来。
- **滑动**：`translateX(旧x − 新x)` + `width` 旧 → 新，`d(DUR.base)` `EASE.out`。
- **CSS**（lab `panel.ts:117-121`）：`.m-seg{position:relative}`；滑块 `position:absolute;border-radius:7px;background:var(--seg-on);box-shadow:0 1px 2px #0002`（与 main `m.css:102-103` 的选中按钮相同）；Sheet 里 `border-radius:0;background:var(--ov-p-bg);box-shadow:none`（同 main `m.css:203`）；按钮 `position:relative;z-index:1`，选中按钮的静态底色改透明。
- **特异性**（去掉 `.lab-has-thumb` 后少了一个类，要重新算）：
  - 「选中按钮透明」写成 `html.m .m-seg>button[aria-pressed=true]{background:transparent;box-shadow:none}`，特异性 (0,3,2)，与 main `m.css:103` 相同，所以放在 `:103` **之后**。
  - Sheet 里 main `m.css:203` 是 (0,4,2)，上面那条赢不了它：选中格会以不透明底色盖住滑块，滑动看不见。所以另加 `html.m .m-sheet .m-seg>button[aria-pressed=true]{background:transparent}`，放在 `:203` **之后**；`:203` 的文字色、`text-shadow` 不变。
  - 按下底色 `html.m :is(.m-bk,.m-arr,.m-btn:not(.pri),.m-status,.m-cols>button):active` 是 (0,4,1)，高于 `.m-btn.danger` 的底色（main `m.css:115`，(0,3,1)），按下时照样显示按下色。
- 首次渲染不滑；`reducedMotion()` 时只定位不滑。

### 6.6 列表 FLIP、新增框、乐观勾

- **FLIP**：计划的 `.m-grp`（依赖 `id:final_status` 串）和案件的 `.m-grp`（依赖 id 串）挂 `useLayoutFlip`（main `src/motion/flip.ts:45`；lab `src/m/pages/Plan.tsx:46`、`src/m/pages/Tasks.tsx:39-40`）。条目增删（新增、删除）、搜索 / 筛选增减时，移动的行补间，移出的行做幽灵淡出。
  - 勾选**不会**引起重排：勾选只写 `manual_status`（main `src/m/pages/planActions.ts:31`），排序是 `sort` 再 `id`（server `src/routes/day-plans.ts:44`，客户端 main `src/m/pages/Plan.tsx:33`）。所以计划的 FLIP 在 demo 里用新增 / 删除条目验；prod 只用案件搜索验。
- **新增框**：计划的新增 `<form>` 由 `useExpand(addBox, q.data !== null)` 控制（main `src/motion/expand.ts:11`；lab `src/m/pages/Plan.tsx:47-48,65-72,101-102`），在「有计划 ↔ 未开始」之间展开 / 收起。为此表单与提示移到 `body` 之外渲染（lab 的结构）。
- **乐观勾**（lab `src/m/pages/PlanRow.tsx:17-25`）：点状态键时，行立刻显示目标状态（`done` ↔ `none`），只是界面层，写入与重取不变（main `src/api/queries.ts:909` 注释：计划写入不是乐观的）。行的 `updated_at` 或 `final_status` 变化时清掉；`LIMIT.optimistic` 内没变化也清掉（写入失败或被丢弃）。
- **勾淡入**：状态标记变化时 `opacity 0 → 1`，`d(DUR.tap)` `EASE.out`。
- 实验室里 `NO_REF`（lab `src/m/lab.ts:322`）是「开关为 0 时传空 ref」的技巧，转正后直接传真 ref，`NO_REF` 删除。

## 7. DL2 桌面文字随语言

### 7.1 接在 L3 上

现状：只有非 ui 的 `<Led>` 进入保持（R1 §6）；纯 DOM、`useCanvas` 画布、ECharts 标签都瞬换（规格 §DL）。

`src/motion/langFade.ts`（lab 114 行）整个转正，去掉「只在 lab.dl > 0 时调用」的前提：
- **纯 DOM**：容器标 `data-lang-fade`。实验室标了这些：设置页各组标题与每个 `Item`（lab `src/pages/SettingsPage.tsx:22-73`、`src/pages/settings/parts.tsx:7`、`CalSettings.tsx:27`、`PredictSettings.tsx:43`、`StatsViewsSettings.tsx:28`）、Toast（lab `src/components/Toast.tsx:86`）、Tip（lab `src/ui/Tip.tsx:48`）、统计的提示区（lab `src/pages/StatsPage.tsx:185`）、说明页「只有中文」提示（lab `src/pages/UsagePage.tsx:40`）。全部照搬。
  - Toast 是手机可达文件，加一个属性不引入任何 import，手机上没有人读它。
- **触发**：`V2App.setLang` 在 `!reduced()` 分支里，`langHoldBegin()` 之后调 `langFadeBegin()`（main `src/V2App.tsx:121`；lab `src/V2App.tsx:123`）。
- **画布**：`useCanvas` 在重画前调 `langFadeAt(el, …)`（lab `src/chart/useCanvas.ts:64`）：语言一轮里，旧图做原位副本，元素保持 opacity 0，到涟漪时刻副本 `DUR.tap` 淡出、元素 `DUR.quick` 淡入。数据重画走第二波（× 0.5）。
- **ECharts**：新 option 落下前调 `langFadeAt(box)`，`setOption` 之后调回调（lab `src/pages/stats/EChart.tsx:110,124`）。
- `degrade() ≥ 2` 时不淡化（lab `src/motion/langFade.ts:47`），与 R1 降级顺序一致。
- 兜底：一个淡化等不到重画（组件中途卸载）时，`d(SETTLE.cap) * 2` 后放出（§2）。

### 7.2 等像素字体（DL2）

- **字体侧**（`src/led/fonts.ts`，lab `:18-55`）：
  - `failed` 集合：加载失败的字形不再被等待（实验室 review R2 N1：否则每次重画都重新请求、等待、失败，画布永远不画）。
  - `collectCuts(f)` + `noteCut(size, glyph)`：在一次绘制里记下 `bits()` 用到的字形（lab `src/led/bits.ts:19`）。
  - `pixelFontsLoading(fams)`：这些字形里还没到的，没请求过的现在请求；全部到了（或失败过）返回 null。
  - `pixelFontLoading(size, glyph)`：ECharts 用。
  - **删除** `__labForgetPixelFonts`（lab `src/led/fonts.ts:53`）和 demo 的 `web/demo/lab/slowFonts.ts`。慢字体预检改用 Chrome DevTools 网络节流（§9.2），src 里不留实验室钩子。
- **范围**：只在 里。画布按 `data-world !== "omote"`（lab `src/chart/useCanvas.ts:68`），ECharts 按 `world === "ura"`（lab `EChart.tsx:108`）。表 的画布与图表不用像素字体，不等待。
- **ECharts**：里 的 12px 字形在加载时，保留旧 option，不 `setOption`（首次加载就是不画）；字体到了 `font` 计数变化（main `EChart.tsx:69-74`），再设一次。
  - 图表的语言淡化在点语言键时（界面一波）就取下（`langFadeAt(box)` 在等待的提前返回之前调用，回调存进 ref），等字体到了、延后的 `setOption` 之后才放出；字体慢于 `SETTLE.min` 时标签照样随淡化换，字体一直不到由淡化的兜底 `d(SETTLE.cap) * 2` 放出（N5 review MEDIUM-2）。

### 7.3 R2-L3：只在真正等待时快照

实验室在 DL2 下**每次**绘制前都复制一份画布（lab `src/chart/useCanvas.ts:72`），字体全部到位后仍然每次复制。

难点是：「要不要等」要画完才知道（`collectCuts` 是在绘制中收集的），而快照必须在绘制之前拍。转正规则：

0. **`reduced()` 为真**：DL2 整个不生效，既不等待也不快照（lead 裁定，R1 §10「关闭动效时一律直接切换」）。画布照今天的方式画：先用回退字体画，字体到了再画一次。ECharts 字体加载中也照常 `setOption`。首次绘制同样不等。
1. **语言一轮里、这次重画拿到了淡化**（`langFadeAt` 返回了回调）：**不快照**。旧图已经由 `langFade` 的副本盖在上面，元素本身 opacity 0。绘制发现要等字体，就让它等着，字体到了重画一次，再放出淡化。
   - 屏幕上看到的：旧语言的图一直在，到涟漪时刻淡成新语言的图，新图已经是像素字体，只画了一次。
   - 这正是「切换后新字形从未请求过」的情况：例如从中文切到日文，`fp12-jp` 还没请求。那次绘制在副本底下用回退字体画，`pixelFontsLoading` 请求并等待；没有人看到回退字体的那一帧。
2. **其余情况**（没有语言一轮、离屏、`degrade() ≥ 2`）：只有在**已经有字形在加载中**时才快照。判断用新导出的 `pixelFontsInFlight()`：`loading` 里有尚未到、尚未失败的字形。
   - 有快照且要等：放回快照，字体到了再画（实验室行为）。
   - 没快照但绘制发现要等（字形从未请求过，例如第一次进 里）：**保留回退字体的这一帧**，字体到了再画一次，也就是今天的二次重画，只在这个少见情况发生。
   - **与实验室的差别**：第一次进 里、字形从未请求过时，实验室因为每次都快照，可以放回旧图，只画一次；转正后这种情况画两次。接受：换来的是稳态零快照。
3. **首次绘制**（`drawn.current` 为 false，且不是 `reduced()`）：要等就不画（放回空白），字体到了再画（规格 §DL2「首次加载同理」）。
4. 字体全部到位时，第 1–3 条都不拍快照（第 0 条本来就不拍）：稳态下每次重画额外创建的 canvas 数为 0。
5. **字体很慢**（MINOR 8）：语言一轮的淡化有兜底 `d(SETTLE.cap) * 2`（1× 时 6s，§2）。字体超过这个时间还没到（例如 Slow 4G 下日文切片约 1.35MB），淡化按兜底放出：屏幕上先露出回退字体的新图，字体到了再画一次。接受；这是网络很慢时的退路，不是常态。

`useCanvas` 里实验室其余的处理保留：`pendingFade`（effect 在字体到之前被清理时，把等待中的淡化交给下一次运行，lab `useCanvas.ts:51,86`）、`waiting` 期间 `ResizeObserver` 不重画、放回快照时按新尺寸拉伸（lab `useCanvas.ts:104-110`）。

## 8. 删除清单（只在实验室里，不进 main）

转正在新分支上从 main 写起，所以这些东西「不移植」就等于删除。列出来是给 executor 和审阅者对照：

| 实验室里的东西 | 处置 |
|---|---|
| `src/motion/lab.ts`（`lab` 对象） | 不移植 |
| `src/m/lab.ts` | 拆成 `src/m/anim/*`（§3），只留胜出分支 |
| MR1 方向滑移、MR3 共享外壳 VT（`labTabClick`、`MR_MOUNTED`、`pageVT`、`.lab-vt-page` CSS） | 不移植 |
| MT2 圆形揭开（`labThemeVT`、`themeVT`、`.lab-vt-theme` CSS、`setTheme` 里的 `flushSync`） | 不移植；`setTheme` 只保留「先放出数据保持，再改主题」 |
| ML1 的零延迟分支（`lab.ml === 2 ? rippleMs : 0`） | 只留涟漪 |
| MD1 单独（`lab.md` 判断） | MD2 包含按钮换入，判断去掉 |
| MP1 单独、`NO_REF`、`labAdd` 双路渲染 | 只留 MP2 一种渲染 |
| DL1 单独（`dl2` 开关） | DL2 包含 DL1 |
| `web/demo/lab/panel.ts`、`web/demo/lab/slowFonts.ts`、`web/demo/entry.ts` 的 `?lab=1` 挂载、`web/demo/tsconfig.json` 的 lab 项 | 不移植 |
| `src/led/fonts.ts` 的 `__labForgetPixelFonts` | 不移植 |
| `web/demo/polyfills.ts` 的非安全局域网替身（lab c5389e60） | 不移植。它只让 iPhone 用 `http://<局域网 IP>` 打开 demo；转正后的真机检查在 prod 上做（§9.4） |
| 测试：`test/m/lab-flush.test.ts`、`test/lab-dl-fonts.test.ts`、`test/lab-dl-useCanvas.test.tsx` | 改写成不依赖 `lab` 的测试，改名（§9.1） |

保留并移植的测试辅助：`test/m/gate.ts`（拦住匹配的请求直到放行，keep-previous 测试用，lab 11 行）。

## 9. 验证

### 9.1 自动测试（每子项各自补，三道关：连跑 20 次、shuffle 种子、全量，RETROSPECTIVE「保留下来的做法」）

| 子项 | 测试 |
|---|---|
| N1 | `test/m/no-led.test.ts` 加「打开的 Sheet 跟随主题 表 → 里 → 表」（lab 版本 :48-59）；`test/m/Plan.test.tsx` 加「未加载的日期保留上一天、更新中、inert」「从未开始的日到未加载的日显示骨架」；`test/m/Timeline.test.tsx` 加「未加载的周保留上一天」「占位但从没显示过一天时显示骨架」；`test/m/Stats.test.tsx` 加「未加载的范围保留整份旧视图」（这五条都在 lab 里有，用 `gate.ts`）；**错误路径**（lead 裁定）：`Plan.test.tsx`、`Timeline.test.tsx` 各一条「新日期的请求最终失败（`gate.ts` 放行时回 500）：「更新中」消失，换成 ErrorState，旧一天的内容不再显示」 |
| N2 | `test/m/anim-page.test.tsx`：换 tab 时旧 `<main>` 留下一个 `[data-ghost]` 副本并在动画结束后删除；同 tab 换参数不出副本；指示条 `left/width` = 当前 tab 的 20%/60%；从 tab 0 到 tab 2 有一次 `animate` 调用且起点 transform 含 `translateX`；`reducedMotion()` 时无副本、无动画；`MobileApp` 卸载后重新挂载在另一个 tab 上：没有 `animate`、没有 `[data-ghost]`。`test/m/theme.test.tsx` 加：主题变化加 `.m-theming`，`DUR.base` 后移除；首次渲染不加；`anim=off` 时不加 |
| N3 | `test/m/anim-lang.test.ts`：§5.3 的抛错测试；文字没变的容器不出副本；`LIMIT.commit` 内无 DOM 变化时副本全部删除；保持期间 query 回答不渲染、落定后同一次提交渲染；**scheduler 在落定、再点语言、hashchange、切主题、`MobileApp` 卸载五条路径后都是 `defaultScheduler`**（用一个测试 query 的 `setQueryData` 后组件是否重渲染来判定）；lab `lab-flush.test.ts` 的「淡化抛错时 flush 不抛、错误晚抛、之后不再淡化」改写进来；§5.3 的第二、三条（判定阶段 `animate` 抛错；隐藏前结束容器上的动画）；`langHoldRelease()` 在没有保持时调用：事先装的自定义 scheduler 与 fetching source 原样不变 |
| N4 | `test/m/anim-day.test.tsx`：有意图时新 key 的行各 `swapIn` 一次、方向对；无意图 / 意图过期 / 首次显示不动；跟手 dx=200 时 transform 不超过 48px；dy 大于 dx 时不跟；没翻日松手用 `EASE.spring`、翻日用 `EASE.out`。`test/m/ui.test.tsx` 加 Seg 滑块：选中变化时滑块位置等于新按钮、`animate` 一次；同 label 重挂载仍从旧段滑；组尺寸变化后滑块按新按钮重定位、没有新的 `animate`。`test/m/Plan.test.tsx` 加乐观勾：点击后立刻 `[x]`，写入失败（stub 500）`LIMIT.optimistic` 后退回；新增一条时其余行有 FLIP 移动、勾选时没有；`test/m/Tasks.test.tsx` 加筛选后 FLIP 被调用（`animate` 计数）。`test/m/css.test.ts` 加：新增按下底色的规则不含 `border-radius` |
| N5 | `test/dl-fonts.test.ts`（由 `lab-dl-fonts` 改名）：失败的字形只请求一次；`pixelFontsInFlight()` 在加载中为真、到了或失败后为假。`test/dl-useCanvas.test.tsx`（由 `lab-dl-useCanvas` 改名）：lab 的两条（等待中的淡化被下一次运行接上；只等自己用的字形）；**新增**：字体全部到位时连续重画 10 次，`document.createElement("canvas")` 调用 0 次；语言一轮里拿到淡化的重画不快照；没有加载中的字形、绘制发现要等时保留回退字体的绘制、字体到了再画一次。`test/EChart` 相关：里 字形加载中不 `setOption`，到了设一次。`test/motion/langFade.test.ts`：`data-lang-fade` 容器在涟漪时刻淡化；文字未变的容器在 `SETTLE.min` 后放掉不闪；`degrade() ≥ 2` 不淡化；组件卸载时 `d(SETTLE.cap) * 2` 后放出 |
| 全部 | `test/m/boundary.test.ts`、`test/m/no-led.test.ts`；`test/motion/tokens.test.ts`（扫描清单含 `src/m/anim/*.ts`，豁免仍为 11）；§3 的 `lab` grep 为空；N2–N4 的动效测试都用 `test/m/anim-env.ts`，`afterEach` 后 `Element.prototype.animate` 恢复原值 |

### 9.2 demo 预检（合并前，Mac）

- 运行：`cd web && npx tsc -p demo && node scripts/build-demo-db.mjs && npx vite --mode demo --port 5199`。
- 手机组用 Chrome DevTools 设备模式（iPhone 12 Pro 尺寸，触摸）打开 `http://localhost:5199/worklog-public/#/m/now`。窄屏会自动进手机外壳（main `src/App.tsx:101,111`）。
- **只在 demo 验的项**（用户 11/12 决定，prod 不写计划）：N4 的乐观勾（勾选后立刻显示、淡入）与计划列表 FLIP（新增一条、再删除它）。demo 的数据库在浏览器里，写入不影响 prod。
- 数据晚到用 R1 的 `?delay=800-1500`（demo `fetch.ts`）：N1 的「更新中」、N3 的数据一波、N4 的换入都要在延迟下各看一次。
- 在 Console 用 `performance` 打点或数 `document.getAnimations()`，记录：MR2 交叉 180ms、指示条 260ms、MT1 260ms、ML2 最远容器延迟 ≤ 600ms（数据波 ≤ 300ms）、MD 换入 260ms + 错开 ≤ 180ms。结果写 `evidence/n*-precheck/`（截图 / GIF 不入库，只提交 INDEX.md）。
- N5：DevTools Network 选「Fast 4G」并勾 Disable cache，刷新后第一次切到日文（字形 `fp*-jp` 从未请求过）。在 Network 面板记下 `fp*-jp` 的到达时间：
  - 到达时间 < 6s：判定「里 的画布与统计 ECharts 在字体到之前保留旧图、只画一次」。
  - ≥ 6s：按 §7.3 第 5 条，画两次是预期，记录时间，不判 FAIL。

### 9.3 prod 抽检（规则 A，合并后立刻）

每个子项的 N 和条目写在计划里，结论写 `evidence/step_NN_audit.md`，同时填 `audit_matrix.md`（表 / 里 / 手机 三列）。语言是偏好的一部分（`PUT /api/prefs` 整体替换），N3、N5 抽检切语言前后按 R1 计划的「prod 偏好不可被抽检覆盖」流程：存 before、结束 PUT 原对象、GET 比对为空。手机主题存在本机 `localStorage`（main `src/m/theme.ts:8-9`），抽检结束把主题选择改回原值。

### 9.4 iPhone 真机手感（MD2、MP2）

verdict 说明手机组是否在真机上看过不确定，所以 N4 上线后由用户在 iPhone 上看一次 prod：
- 时间线 / 计划：慢慢左右拖动看跟手与阻尼；短拖松手看 spring 回弹；长拖翻日看换入。
- 按下：tab 外的方括号键、‹ ›、行、Seg、状态键，各按住 0.5s 再松开。
- Seg：时间线「全部 / 未关联」、统计范围，看滑块。
- 结论（每项 OK / 不舒服 + 一句话）写 `evidence/step_24_iphone.md`。不舒服的项开 `motion-n4-fix` 修，或在该项只回滚这一块；这一步不挡合并，但 N4 在它有结论之前不标 done。

### 9.5 Win11

`WIN11-RUNBOOK.md` 每个子项追加一节（§N1–§N6），格式同现有 §M1–§M6。手机组在 Win11 Chrome 的 DevTools 设备模式里做（窄屏进手机外壳；触摸模拟可以拖动）。DL2 在桌面 `#/v2/settings`、`#/v2/stats` 里 表 / 里 各切一次语言。每项记 smooth / janky，结果写 `evidence/win11/nN_results.md`。

## 10. 约束（不变）

- 关闭动效（系统或设置）时一律直接切换：手机经 `reducedMotion()`，桌面经 `reduced()`。
- R1 §11 全部：`busy` 锁、浮层 `data-ov` 状态机、`led/registry` slots 不改语义。
- 计划写入仍不是乐观的：乐观勾只在界面层。
- prod 抽检不写计划（用户 11/12 决定）：不勾选、不新增、不删除。
- 不加新的设置项：仍然只有 速度 / 表⇄里 / 动效（规格「已定」1）。手机没有速度设置（main `src/m/MobileApp.tsx:40`）。

## 11. 拆分

每个子项独立上线，各带独立 review、合并前检查、prod 抽检、Win11 一节。串行 N1 → N6，每个都从合并后的 main 开 worktree `motion-nN`。

| 子项 | 内容 | 依赖 | 理由 |
|---|---|---|---|
| N1 | 无条件修复：Sheet 跟随主题、三处 keep-previous、`check:m` 缺的 fixture | — | 纯修毛病，没有动画；先上能独立看出「不闪了」 |
| N2 | MR2 交叉淡化 + 指示条、MT1 颜色过渡；`m/anim/ghost.ts`、`page.ts` | N1 | 外壳层，改动集中在 `MobileApp` / `TabBar` / `m.css` |
| N3 | ML2：界面一波、数据保持与放出、R3 LOW 修法；`m/anim/lang.ts`、`LIMIT` | N2（用 `ghostOf`） | 全局 scheduler 风险最高，单独审 |
| N4 | MD2 + MP2：换入、跟手、按下底色、Seg 滑块、列表 FLIP、新增框、乐观勾；`m/anim/day.ts` | N1（keep-previous 是换入的前提）、N3（`LIMIT` 在 N3 建立） | 都在页面层；真机手感一起看 |
| N5 | DL2：`langFade` 转正、等字体、R2-L3 修法 | — | 桌面，独立于手机 |
| N6 | 规格「直接修」里第 1 轮留下的 5 个 LOW（TaskDrawer `flow-root`、`useExpand` 结尾跳、卸载时 Drawer 克隆、InlineEdit 溢出、「已关闭」区展开时行 `swapIn`，只在 表） | — | 规格 §直接修写明「转正计划里单独一个子项」；与 2a 的候选无关，放最后，不挡前面 |

与建议拆分的差别：
- 「手机动效原语」不放 N1，而是随首个使用者进入（`ghost.ts`、`page.ts` 进 N2，`lang.ts` 进 N3，`day.ts` 进 N4）。N1 的修复一个原语都不用；提前合入没有调用者的代码，审阅只能看单元测试，看不到实际效果。
- 加 N6，理由见上表。

收尾：RETROSPECTIVE.md 追加「第 2a 轮转正」一节（规则 C）；之后才是 2b 实验室（RF / MQ / HU / DG）。
