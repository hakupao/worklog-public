# 排查记录与 `wl diag` 设计

日期：2026-11-02

## 1. 为什么做

这个项目的开发和运维都由 agent 完成。用户希望出问题时只需说一句“PDF 又失败了”或报一个编号，agent 就能快速定位并修复。

2026-11-02 的 PDF 故障暴露了这些缺口：

- agent 读不到历史日志：wrangler 的 OAuth 没有 Workers Logs 权限，只能借用户登录的控制台。
- 错误信息不全：`console.error("...", e)` 丢了错误文字，只剩调用栈。
- 被捕获的 502 在调用统计里算成功，从统计里看不到失败。
- 没有分步耗时，也没有成功记录可对比，只能靠推测判断卡在哪一步。
- 用户看到的“PDF 生成失败”和日志之间没有关联，只能靠时间去找。
- 部署版本没有和失败关联，判断是否由新版本引入要手动比对。

**成功标准：** 重现类似故障时，新的 agent 只靠仓库里的手册和一条 `wl diag` 命令，几分钟内就能回答：哪次请求、哪个版本、卡在哪一步、错误文字是什么、同一操作平时多快。

## 2. 目标与边界

**目标**

1. 记录所有失败、慢请求、关键操作的每次运行、浏览器端错误和采集器错误。
2. 服务端失败的提示带短编号，可直接定位到那一次。
3. 用 `wl diag` 查询，只依赖项目现有令牌。
4. 仓库里有一页排查手册，agent 能找到入口。

**不做**

- 查看页面、告警推送、外部日志服务。
- 记录每次正常请求，或用户的每次点击。
- 自动修复。

**绝不能发生**

- 主动记录报告正文、会话内容、模型提示词和回复、任务标题、请求体、Cookie、令牌或 JWT。错误文字的处理见 §4.5。
- 记录功能失败时影响正常请求（报错、变慢到可察觉、改变响应）。
- 超出 Workers Free 或 D1 免费额度。

## 3. 约束

- Cloudflare Workers Free 加 D1。D1 是唯一存储。Worker 的 CPU 额度已被 PDF 请求用到 56–129 ms，这些请求目前未被中断，但本设计不能明显增加每个请求的 CPU。
- 公开镜像（`worklog-public`）会导出 `server/`、`web/`、`collector/` 和 `docs/design`。代码和本文档不能含本人环境的信息；手册放 `docs/ops.md`（私有）。
- demo 站在浏览器里运行 `server/src`，用 sql.js 代替 D1，并替换了 `pdfDeps.htmlToPdf`。新代码不能破坏 demo。
- D1 迁移要在推送前手动执行（Workers Builds 在推送时部署）。
- 现有 Worker 认证（`server/src/auth.ts`）对 `/api/*` 同时接受 Access JWT 和 bearer 令牌，CLI 用 bearer 加 Access service token。
- 采集器有两台机器（Mac 和 Win11），Win11 要走 runbook 更新，所以服务端必须兼容没升级的旧 `wl`。

## 4. 记录什么

一张 D1 表 `diag_events`，写入后不更新，保留 30 天。

| 字段 | 内容 |
|---|---|
| `seq` | 自增主键 |
| `id` | 排查编号，5 位，Crockford base32（去掉易混字符），大写，用户可读。不要求唯一，见下文 |
| `at` | 服务器写入时的 UTC ISO-8601 时间 |
| `kind` | `request`、`op`、`client`、`collector` |
| `name` | 路由模板或操作名，如 `GET /api/reports/:week/pdf`、`pdf.render`、`harvest` |
| `outcome` | `started`、`ok`、`slow`、`fail` |
| `status` | HTTP 状态码（没有则 NULL） |
| `ms` | 总耗时 |
| `steps` | JSON，分步耗时，如 `{"launch":1200,"load":800,"fit":200,"print":900}` |
| `error` | 错误文字，截断到 2000 字符 |
| `stack` | 调用栈，截断到 4000 字符 |
| `context` | JSON，少量允许的字段，如 `week`、`lang`、`fonts_embedded`、`still_loading`、`machine`、`url_path` |
| `version` | 部署版本 ID（Worker 事件）或 `wl` 版本（采集器事件）或页面构建版本（浏览器事件） |

**一次请求一个编号（决定）。** 编号在请求开始时生成并放进请求上下文，这次请求的所有记录共用它：失败的 PDF 请求会有 `pdf.render`（带步骤）和 `request`（带状态码）两行，两行都带错误文字。`wl diag <编号>` 把同编号的行按时间排序后合并显示。cron 和采集器事件每次运行各生成一个编号。

编号不做唯一校验：它在写入前已发给用户，发现冲突也无法更换。5 位约 3300 万种，偶然重复时查询会显示多组记录，按时间能分开。

### 4.1 请求（`kind=request`）

Hono 中间件覆盖 `/api/*`，并加上 `app.onError`：

- **所有 5xx 都记。** 包括被路由捕获后返回的 502、503。未捕获的异常也要记，并返回带编号的 500（现在由运行时兜底）。
- **慢请求记。** 默认阈值 5 秒，按路由模板可覆盖（AI 生成类路由提高到 60 秒，PDF 15 秒）。
- **4xx 不记。** 401、404、409、422 属于正常流程。
- 路由内的错误怎么传给中间件由实现决定，但必须拿到错误文字和调用栈，不能只有状态码。
- 只记路由模板和允许的路径参数，不记查询字符串全文。

诊断接口自身（§5）不记录，避免自我放大。

### 4.2 关键操作（`kind=op`）

这些操作每次运行都记，成功也记，用于和失败对比：

| 名称 | 步骤 |
|---|---|
| `pdf.render` | `fonts`、`launch`、`load`、`fit`、`print`；上下文 `week`、`lang`、`fonts_embedded`、`fit_step`、`still_loading` |
| `compose.generate` | `model`、`translate` 等，由实现根据代码划分；上下文 `week`、`model` |
| `translate.sweep` | 汇总数字（处理、失败条数），不含文本 |
| `digest.refresh` | 每次刷新每周一行，上下文 `week` 和结果计数 |

`translate.sweep` 和 `digest.refresh` **只有实际处理了内容或失败时才写**，否则每天多出几百行。`DIGESTS_AUTO=off` 时 `digest.refresh` 不写。`scripts/digests-local.mjs` 这条本地路径不在本次范围内，它有自己的输出。

**被运行时直接终止的情况（决定）。** `pdf.render` 和 `compose.generate` 这类低频长操作，在开始时多写一行 `outcome=started`，结束时再写结果行。运行时杀掉 Worker 时，结果行不会出现，`wl diag` 把“有 started、无结果且超过 5 分钟”的显示为“未结束”。这种情况只能知道是哪个操作和编号，不知道卡在哪一步，要再看 Workers Logs（手册里写明）。

提供一个小工具（如 `withOp(env, name, ctx, fn)` 加 `step(name, fn)`），新增操作只需一行包裹。`server/src/report/pdf/browser.ts` 现有的 `pending` 收集结果放进 `still_loading`。

### 4.3 浏览器端（`kind=client`）

新增 `POST /api/diag/client`（认证同其他 API），由这些地方发送：

- `web/src/App.tsx` 的错误边界。
- `window` 的 `error` 和 `unhandledrejection`。
- `web/src/api/client.ts` 的网络错误（fetch 抛错）。
- `downloadPdf` 等绕过 `request` 的 fetch。

规则：

- 只发送错误文字、调用栈、页面路由（hash 去掉查询部分）和构建版本。
- 同一条错误每次页面加载最多发一次；每个页面每分钟最多 5 条。
- 发送失败时静默忽略，绝不递归上报。
- 401 和用户离线不算错误。
- 服务端按大小校验并截断，单条上限 8 KB。
- demo 站不上报。

### 4.4 采集器（`kind=collector`）

新增 `POST /api/diag/collector`。`wl` 运行 harvest 时：

- 一次运行最多一条事件。以下情况算失败并上报：运行报错退出，或 `Rejected`、`Lost` 大于 0。内容是错误文字（已去除家目录路径）、阶段、计数和耗时。
- `Fallback` 和 `Parked` 不算失败：前者在 Claude 额度用完时会持续发生，后者通常表示离线。它们的计数只在已有事件的 `context` 里顺带记录。
- `harvest` 之外的 `wl` 作业（周回顾、计划判定、成果物判定）按作业名记录，规则相同：作业报错才上报。
- 成功不上报，因为心跳已经有成功记录。
- 上报失败不进入 outbox，也不影响 harvest。

旧版 `wl` 不发这个请求，服务端不需要做额外处理。

### 4.5 错误文字的内容（决定）

错误文字有时会带上内容（如模型回复解析失败的片段），又是排查最需要的信息。处理方式：

1. **整改已知抛错点。** 实现时审查模型调用相关的抛错和日志，包括 `server/src/report/digests.ts`（解析模型回复）和 `server/src/routes/pdf-compose.ts`（隐藏案件名 `leak`、`String(e)`）。这些位置改成只带错误类别和长度，不带内容。
2. **统一清洗。** 所有 `error`、`stack`、`context` 写入前经过同一个函数：去掉 URL 查询字符串、bearer 令牌和 JWT 样式的字符串、家目录路径，再截断。
3. **接受的残留风险。** 浏览器或第三方库的错误文字是任意字符串，可能偶尔夹带页面文字。数据存在同一个 D1、同样的认证之后，不扩大可访问范围，所以接受。

测试断言：请求体、查询字符串、令牌不会进入记录；已知抛错点的错误不含模型回复。

### 4.6 部署版本

使用 Cloudflare 的版本元数据绑定（`version_metadata`）。`env.ts` 里设为可选，测试和 demo 没有这个绑定时 `version` 写 `unknown`。

## 5. 写入与查询

### 写入

- **不阻塞响应。** 通过 `executionCtx.waitUntil` 写入。没有 `waitUntil` 的环境（测试、demo）用可注入的方式处理。
- **永不影响结果。** 写入的所有错误都被吞掉，只 `console.error` 一行。
- **限量。** 每个 Worker 实例按 `name` 限流，同名事件每分钟最多 20 条，超出的只计数，下一条写入时放进 `context.dropped`。这是防止故障时写爆 D1 免费额度的主要手段。
- **清理。** 现有的每小时第一次 `*/5` cron 顺带删除 30 天前的记录。
- **失败优先。** 限流时 `fail` 优先于 `ok`：`ok` 和 `slow` 共享较小的配额（每分钟 5 条）。
- **同一次请求一起留下。** 是否限流按编号判定一次，同编号的行要么都写，要么都不写，避免只留下半条记录。

### 查询

`GET /api/diag/events`，参数：`id`、`since`（默认 24 小时）、`until`、`kind`、`name`、`outcome`、`limit`（默认 50，上限 200）。按时间倒序返回。需要 `(at)` 和 `(name, at)` 索引。

`GET /api/diag/summary?since=`：按 `name` 和 `version` 分组，给出次数、失败数、耗时 p50 和最大值，以及最新的部署版本。没有编号时 agent 从这里开始，也能一眼看出是否由新版本引入。

### `wl diag`

新增子命令，默认输出面向 agent，简洁且可读，`--json` 输出原始数据。

```
wl diag                          # 最近 24 小时汇总，加最近的失败
wl diag E7K2                     # 这个编号的完整记录
wl diag --name pdf.render --since 7d
wl diag --fail --since 2h
```

用现有配置和 `collector/internal/api` 的客户端发送请求。

## 6. 面向用户的错误编号

- `/api/*` 的 5xx 响应 JSON 增加 `diag_id` 字段，并加响应头 `X-Diag-Id`。**现有字段不变**（测试断言了 `{ error: "pdf failed" }` 这样的完整 JSON，需要同步更新测试）。
- 编号必须在响应返回前生成，写入可以稍后进行。
- 网页把编号附在现有失败提示后，如“PDF 生成失败 · E7K2”。首先覆盖 PDF、AI 生成和通用的请求错误提示。三种语言共用同一格式。
- 手机界面和桌面界面都要显示。
- **只有服务端返回 5xx 时提示才带编号（决定）。** 浏览器自身的错误和网络失败只进记录，提示不带编号，也不为此等待上报。这些情况用 `wl diag --since` 按时间查。

## 7. 排查手册

在 `docs/ops.md` 增加“排查”一节，并在 `CONTRIBUTING.md` 或 agent 能看到的入口留一行指向：

1. 从 `wl diag` 或 `wl diag <编号>` 开始。
2. 怎么判断是不是新版本引入：看 summary 的版本分组。必要时用 `wrangler rollback` 回退。
3. 怎么用本地 `wrangler dev` 配 `"browser":{"binding":"BROWSER","remote":true}` 探测真实 Browser Run。**本地 Chrome 和 Browser Run 行为不同，这是 2026-11-02 的教训。**
4. Workers Logs 是后备，只能通过用户登录的控制台读取。

## 8. 验证

- 单元测试：
  - 中间件覆盖 5xx 记录、慢请求、4xx 不记录、限流。
  - 写入失败不影响响应。
  - 记录内容不含查询字符串、请求体和令牌。
  - 清理任务。
  - `wl diag` 输出。
- 真实演练（上线后）：
  - 临时制造一次 PDF 失败（比如对临时版本注入错误），确认提示带编号，`wl diag <编号>` 能看到错误文字、步骤和版本。
  - 让一个不了解上下文的 agent 只凭手册和编号回答 §1 的问题。
- 跑一周后核对 D1 行数和写入量，确认没有逼近免费额度。

## 9. 已知局限

- Worker 被运行时终止时，只有 `started` 行，没有步骤和错误文字。
- 记录写入本身依赖 D1。D1 故障时只能看 Workers Logs。
- 进程内限流按 Worker 实例计算，多实例时总量可能略高于配额。

## 10. 留给实现者决定

- 文件组织和工具函数的具体形态。
- 路由捕获的错误如何传给中间件（如 `c.set("diagError", e)` 或封装辅助函数）。
- 迁移编号和索引细节。
- `wl diag` 的文字排版。
- 哪些通用错误提示值得首批附编号（PDF 和 AI 生成必须有）。
