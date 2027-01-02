# 当前开发交接

## 2027-01-02 · 个人资源中心低余量提醒线与快捷步进

为[个人资源中心](../features/resources.md)数值型额度池新增可选 `lowThreshold`（绝对低余量提醒线，百分比池 0–100）、`lowOnly` 自定义视图筛选，以及卡片与详情页的快捷 `−` / `+` 步进（`observe` 登记 `spend` / `reading` 事实，`rolling` 仅支持 `−` 消耗）。低于提醒线自动标记 `low` 并汇入 `state.notice`、资源卡片、首页「今天」及 `resource:<id>` 事件基线。涉及 `src/shared/resource-rules.js`、`src/desktop/resources.js`、`web/src/Resources.jsx`、`web/style.css`、`web/sw.js`（升至 `v24`）、`templates/desktop-instructions.md` 与文档。未运行测试、类型检查、lint、语法检查、构建、重启或浏览器验收；待重启服务并强制刷新后验收。

## 2027-01-01 · 后台只读查询与临时网页清理

新增 `cb_public_read` 匿名公网 HTTPS GET/公开检索，按来源回执和截断说明核验；复用既有额度后台读取。事项可在编辑页设为不打开浏览器，并在服务端限制执行；实际需交互的后台单轮有独立会话，结束释放时清理临时页，保留明确交付物、人工等待和非任务页面。实际任务及核销留本机。未运行项目测试、构建或浏览器交互验收；服务重启后新工具/权限生效。

更新：2026-12-28。先读 AGENTS.md、PRODUCT.md 和对应功能档案，再看实时 Git 状态。

## 当前批次：托管事项本地边界（2026-12-31）

任务一次性导入后由工作台保存状态及核销，不读写外部源文件；Agent 工具不返回原始导入定义作为执行依据，过期技能默认仅历史元信息。文件订阅真实路径限制在工作台 memory 内，API Key 浏览器禁用任意脚本/CDP、外部文件上传与接管其他标签页，并将截图/PDF 输出路径收束至工作台目录。外部资料导入由用户手动完成；这是工具入口限制，不等同操作系统沙箱。个人任务定义及实际记录留本机，不进入公开仓库。未执行项目测试、构建或 UI 验收，代码在服务重启后生效。

## 此前批次

[生活时间线](../features/personal-activity-plan.md)默认精简相邻记录，可只看事情或展开原记录。增加本机应用、项目和作品名，工具提供不带本机名称字段的 `cb_life summary`。保留低频截图、内存和队列保护、应用排除与可选主 API 判断。缓存 v23。未运行测试、构建、重启或界面验收。下次启动并刷新后关注历史记录的分组、新名称准确性、设备事件时间与手工修订保留情况。

## 上一批次

已修复自动活动记录的三处根因（`src/desktop/activity-capture.ps1`、`activity-capture.js`、`life-sources.js`、`life-log.js`、`tools.js`、`templates/desktop-instructions.md`、`web/src/LifeTimeline.jsx`、`web/src/Records.jsx`、`web/sw.js` 升至 `v21`）：
1. **本机采集死锁**：Windows PowerShell 5.1 中 `[Console]::In.ReadLineAsync()` 在 `SyncTextReader` 上同步阻塞主线程导致从不输出采样；改用 C# `ConcurrentQueue` + 后台读取线程，加上 `$ProgressPreference='SilentlyContinue'`，补齐 `lastSampleAt` 状态区分（「启动中（尚无采样）」与「记录中」+ 最近采样时间），并在 `status: 'ready'` 观察或同帧延长后按需触发 `resegment`。
2. **Veglia 多设备解析与工具调用**：按实测 `vegila` 返回格式重写快照/事件解析（`get_context`、`get_phone_activity`、`get_devices_activity`、`get_device_activity`），加入基于在线 PID + 前台进程名的本机设备识别去重与隐私泛化，状态栏透出活动片段数与 `partial` 提示。
3. **对话记录与「记下一刻」未进入生活时间线**：更新 `templates/desktop-instructions.md` 与 `tools.js` 描述，把用户日常活动／进展自述／日程统一导向 `cb_life`；`cb_observe` 收到 `kind=life && evidence=user` 时通过 `lifeLog.recordFromObserve`（按 `obs:<id>` 去重）兜底镜像到 `LifeLog`；页面「记下一刻」弹窗改为直接调用 `api('life', { action: 'record', ... })`。

已通过只读探针确认原 `activity-capture.ps1` 卡死根因、`Emit-Sample` 可用以及 `vegila` 四个工具返回结构；未运行项目测试、类型／语法检查、lint、构建、服务重启或浏览器 UI 验收，待重启工作台并强制刷新浏览器实机确认。

此前批次：已为聊天队列补齐**无缝插话（立即发送）**（`src/adapters/runtime/codex/rpc-client.js`、`src/desktop/agent.js`、`api-agent.js`、`api-review.js`、`agent-pool.js`、`app.js`、`server.js`、`task-history.js`、`image-materials.js`、`page-actions.js`、`panel.js`、`web/src/Chat.jsx`、`PageAssistant.jsx`、`RunProgress.jsx`、`web/style.css`、`web/sw.js` 升至 `v20`）：回复期间发送的新消息继续默认排队，点击排队消息旁的「立即发送」可不中断当前回合直接并入（Codex 走 `turn/steer` RPC，API Key 走工具批次后／拟答复前安全边界注入并同步复核输入）；目标追问与决策评分分析保持排队。已用 `codex app-server generate-json-schema` 核对本机 Codex CLI 0.177.3 的 `turn/steer` 协议，未运行项目测试、类型／语法检查、lint、前端构建、服务重启或浏览器 UI 验收，待重启工作台并强制刷新浏览器实机确认两种模式。

已完成此前四项收尾改动（待重启工作台并强制刷新浏览器验收）：

1. **本机 Ollama 向量预设**（`src/desktop/retrieval.js`、`web/src/RetrievalSettings.jsx`、`docs/features/unified-retrieval.md`）：设置页新增「填入本机 Ollama」预设（`http://127.0.0.1:11434/v1`、`qwen3-embedding:0.6b`）。前序会话已在本机实测返回 1024 维向量并重建 2,389 个索引片段，代码内预设按钮待刷新验收。
2. **主 API 任务复核与按回执撤销**（`src/desktop/api-agent.js`、`api-review.js`、`review-undo.js`、`store.js`、`run-progress.js`、`web/src/Settings.jsx`、`RunProgress.jsx`、`docs/features/api-review.md`）：API Key 模式下拟好答复后由同一主 API 独立复核一次，支持关闭／仅修订答复／自动修正（默认）；按 46 个工具、143 个入口边界支持精确改字、按本轮回执撤销（含待办提醒重建与生活时间线范围恢复）及受限补查回读。
3. **精简聊天界面 UI**（`web/src/Chat.jsx`、`RunProgress.jsx`、`PageAssistant.jsx`、`MessageSave.jsx`、`web/style.css`、`web/views.css`、`web/sw.js` 升至 `v19`）：正文区仅保留消息、简短运行状态与必要操作，模型、请求次数、用量和步骤收进点击展开的执行详情弹窗。
4. **移除副模型 Magpie 与网络回退，统一单一主 API 并新增「外部 Agent 跟踪」**（删除 `magpie.js`、`magpie-agent.js`、`network-fallback.js`、`fallback-review.js`、`MagpieSettings.jsx`，新增 `ApiModelField.jsx`，改写 `docs/features/main-api.md` 并把 `magpie.md` 标为历史归档）：旧自动事项迁回 `main`，强制副模型事项迁为 `external`，迁移变更在启动时落盘；外部跟踪事项阻断定时/事件/手动代跑并提供负责人与进展登记，补充 `shared.jsx` 中 `waiting` 状态标签。

本批未运行项目测试、类型／语法检查、lint、前端构建、服务重启或浏览器 UI 验收，待重启工作台并强制刷新后实机确认。

已接入[本机数据与迁移](../features/local-data.md)与设置页说明，新增 `npm run data -- schema`。时间线固定使用 Veglia 与华为运动健康，取消选源，按最近三天读取睡眠。用户反馈重启并刷新后已能获取睡眠数据，未确定当时加载的代码版本。完整批次下次启动加载。待用隔离副本验收外部修改冲突、批处理回退与恢复。本批未运行验证或迁移。

已修复华为健康返回无类型睡眠（`kind: "unknown"`）导致生活日始终显示「边界待补」的问题：`src/desktop/life-log.js` 新增 `effectiveKind()`（未标类型且时长 ≥ 180 分钟视为主睡眠，否则为小睡，展示层透出 `rawKind` 不改写磁盘记录），`range()` 拆分 `pending` 与 `ongoing`；`web/src/LifeTimeline.jsx` 在 `ongoing` 时显示「起床时间 – 至今」。待重启工作台并刷新页面验收；未运行测试、构建或浏览器验证。

已实现[AI 主动记录日常活动与生活日程](../features/personal-activity-plan.md)第一版源码：`src/desktop/activity-capture.ps1` + `activity-capture.js`（前台窗口与 WinRT 媒体状态采集、隐私进程/标题门控、DPAPI 保护的 AES-256-GCM 帧缓存、去重与 2 GB 上限），`activity-vision.js`（固定本机 Ollama `qwen3-vl:4b-instruct`，空闲/GPU 低负载单路识图与叙述润色，识别写入后删除加密帧），`life-log.js`（动态分段、短暂插曲、伴随媒体、生活日划分、计划分离、人工编辑/拆分/合并/调整/删除墓碑、范例学习、口述记录与撤销），`mcp-http.js` + `life-sources.js`（读取 `~/.codex/config.toml` 的 HTTP MCP 服务，统一绑定活动与睡眠来源），`web/src/LifeTimeline.jsx`（接入 `Records.jsx` 的生活时间线页，`web/sw.js` 升至 `v17`），并新增 `cb_life` 工具与 `templates/desktop-instructions.md` 规则。外部 AI 一律不接收活动数据。已只读核对 `http://127.0.0.1:11434/api/tags` 含 `qwen3-vl:4b-instruct`，以及 `~/.codex/config.toml` 中 `vegila` / `health` 为 HTTP 类型。待下次启动后确认固定来源同步结果；未运行测试、构建、语法检查、浏览器或采集脚本实测。

修复 `设置 → 主 API 与唤醒`（`web/src/Settings.jsx`、`web/src/MainApiSettings.jsx`、`web/views.css`）切回 Codex 订阅入口缺失与保存无效的问题：当实际生效为 API Key 接口且视图切到 `Codex 订阅` 时，提示条内直接提供「立即切回 Codex 订阅」按钮，表单提交按钮同步变为「保存并切回 Codex 订阅」并实际调用 `api('main-api', { action: 'save', mode: 'codex' })`；在 `API Key + 接口地址` 视图明确区分上方「保存工作节奏设置」与下方「保存并切换到 API 接口」，并将「切回 Codex 订阅」按钮收敛为仅在 API 模式启用时显示。待刷新或重启工作台后实机验收；未运行测试、构建或浏览器验证。

开放所有 AI 额度卡片的删除／移除与恢复能力（`src/desktop/quotas.js`、`web/src/Quotas.jsx`、`web/views.css`）：手动条目与 Antigravity 账号支持直接删除，Deck 手动条目、`Gemini 网页`、`Codex`、`DeepSeek` 等外部卡片支持一键隐藏并在页面底部恢复栏还原（隐藏的 `Gemini 网页` 不再继续轮询）；若卡片仍被资源中心或工具引用，二次确认可一键解除关联并移除。待重启工作台并强制刷新浏览器验收；未运行测试、构建或浏览器验证。

修复 Antigravity 重复授权卡片、补齐实时 Gemini 额度聚合并完成一轮工作台视觉与交互对齐优化：`src/desktop/antigravity-oauth.js` 改用兼容 Quota Deck 的 `ag-<hash>` ID 并按 ID/邮箱去重合并；当 `retrieveUserQuotaSummary` 不含 Gemini 组时，自动补充并置顶 `fetchAvailableModels` 的实时 Gemini 剩余比例与重置时间。`src/desktop/resources.js` 为引用额度透出 `source`，`web/src/Resources.jsx` 改为统一工具栏与搜索栏、消除重复标题、对齐所有权益行与「更新状态」按钮、内嵌额度进度条及「重新授权／单来源刷新」快捷按钮。`web/src/Quotas.jsx` 优化标题换行与重置倒计时，`web/src/WorkspaceNav.jsx` 替换重复导航图标，`web/style.css` 与 `web/views.css` 升级为更克制统一的设计令牌、粘性顶栏、语义徽章与卡片网格，并清除未读提醒 `border-left` 强调边；`web/sw.js` 升至 `cyberboss-shell-v16`。已在本机合并重复账号并实测读取到 Gemini 实时额度；未运行项目测试、构建或浏览器验收。

为[个人资源中心](../features/resources.md)新增通用 `status`（状态型：现在可用／暂不可用，可选预计恢复时间，无进度条）额度池模式，支持卡片与详情页一键「更新状态」，并将多权益订阅（自动额度 + 不限量 + 状态型/重置池）收拢展示。同时将 [AI 额度](../features/ai-quotas.md)的 Antigravity 能力原生迁入 CyberBoss（`src/desktop/antigravity-oauth.js`）：支持 Google OAuth PKCE 登录、Windows DPAPI 账号及客户端配置存储、旧版 Quota Deck 账号一次性自动迁移、Windows 系统代理探测、明确中文错误提示，以及在额度卡片上直接「删除账号／条目」和「重新授权」。OAuth 客户端密钥不写入公开源码。待重启工作台后实机验收；未运行测试、构建或浏览器验证。

修复 `a421df2` 引入的 CSS 特异性回归（`web/style.css`、`web/sw.js`）：`button:hover:not(:disabled)` 权重为 `(0,2,1)`，高于 `.goal-item-title:hover` 等 `(0,2,0)` 规则导致悬停仍显示深绿底。已用 `:where(...)` 将基础 `button` / `button:hover:not(:disabled)` / `button:disabled` 权重降为零，显式保留 `.primary:hover` 悬停加深，同步收敛 `.secondary` / `.icon-button` / `.text-button` / `.segmented button` 悬停权重并将 PWA shell 缓存升至 `v15`。CSS 按请求直读磁盘，强制刷新浏览器（`Ctrl+F5`）即可生效。未运行测试、构建或浏览器验收。

为「随手用 → [愿望寄存处](../features/wishes.md)」补齐页内 AI 介入能力：页头恢复「让 AI 帮我」入口，每条愿望行补充单条 `AskAbout` 按钮，新增 `cb_wishes` 工具（`wishTool` 复用 `Wishes` 规则与版本检查，同步接入 `page-actions.js`、`api-agent.js`、`desktop-instructions.md`），写入后递增 `pageRevisions.wish` 触发页面实时刷新。支持自然语言寄存／编辑／删除愿望、设定或结束生活重心以及抽取／放回／兑现。待重启工作台后实机验收；未运行测试、构建或浏览器验证。

修复 [AI 额度](../features/ai-quotas.md)中 Codex 订阅误判过期及刷新触发分散问题：当未手填到期日、Codex 已成功返回实时限额窗口且本机 `auth.json` 中的 `chatgpt_subscription_active_until` 早于本次读取时间时，不再判定为 `已到期` 或屏蔽窗口可用性与优先级排序，卡片与设置弹窗会提示本机记录已滞后。同步在首页「今天」、个人资源中心（含总览及顶部「刷新额度」按钮）、工具箱、工具详情，以及 Agent 调用 `cb_toolbox(quotas)` / `cb_resources` 读取前接入按需自动刷新（5 分钟冷却，Agent 最长等待 15 秒，`cb_toolbox` 支持 `refresh: true`）。待刷新或重启工作台后实机验收；未运行测试、构建或浏览器验证。

已完成一轮工作台全局 UI 对比度与交互状态优化（`web/style.css`、`web/views.css`、`web/goals.css`、`web/graph.css`、`web/habits.css`）：修复全局 `button:hover` 深绿底色泄漏到浅色／透明按钮导致深字配深底难以辨认的问题（目标与待办标题、全局 `.segmented` 分段切换、减少决策场景卡片、任务详情到点提醒行、额度与目标对话标签），修复深色 Toast 关闭按钮悬停白字配浅底问题，补齐禁用按钮悬停拦截、缺失的悬停反馈、`a.secondary` 链接按钮样式、非错误 `.alert` 提示底框，并整体提升弱对比文字与徽章的可读性。仅改前端样式，待刷新或下次启动后实机确认，未运行测试、构建或浏览器验收。

[个人资源中心](../features/resources.md)第一批源码已接入日常导航、总览、资源及订阅/账户编辑、规则引擎、事实历史、模板、可保存视图、页内 AI、旧额度引用、工具、检索和图谱。待下次正常启动加载，未运行测试、语法检查、构建或实机验收。资源状态事件复用现有显式订阅；续费作业自动同步、控制面板固定资源、使用统计与新增适配器仍待后续。

[主 API 切换](../features/main-api.md)已接入设置页：主 Agent 可在「Codex 订阅」与「API Key + 接口地址」之间切换，API 方式调用兼容 OpenAI Chat Completions 的模型并沿用工作台工具。已用本机 mock 接口验证配置保存、地址归一化、密钥不回显、模型目录、工具调用回合与路由；已检查后端 JS 语法与前端 JSX 转换。未重启工作台、未运行项目测试、构建或浏览器验收，未调用真实第三方模型。待实机确认真实模型兼容性、图片输入、取消与长任务行为。

## 此前批次（待逐项验收）

「随手用 → [愿望寄存处](../features/wishes.md)」已接入生活重心、文字愿望和奖励抽取。待下次启动加载，实际的跨日解锁、抽取后恢复及兑现待验收。未运行测试、构建、重启或浏览器操作。

[AI 额度](../features/ai-quotas.md)已接入工具箱、工具设置与详情、Agent 只读查询。配套本机读取组件已单独编译成功。工作台待下次启动加载，未运行工作台测试、构建、浏览器或真实账号查询。待实际使用确认各来源读数、账号授权、期限和优先顺序。

[目标与共用待办](../features/goals.md)已接入待办、[彩色节点图谱](../features/unified-retrieval.md#关系图谱)和目标路径。页内 AI 支持直接整理与循环追问，确认阶段小结后可写回优先级、取舍和步骤。待下次启动加载。未改真实记录，未运行测试、构建、重启或浏览器验收。待体验跨页续问、单目标范围、小结确认、图谱往返和待办创建确认。

本次重启同时加载了下方此前注明「下次启动加载」的源码。相关功能的实机验收仍按各项记录跟进。

「随手用 → [音乐播放馆](../features/music.md)」已接入独立本机歌单、B 站内嵌播放、手动换版和页内 AI。已用本机 MCP 搜索函数获取视频信息。下次启动加载，未运行测试、构建或重启。实际播放、搜索换版、短链和 AI 加歌待验收。

[控制面板](../features/daily-workflows.md#控制面板)的「持续关注」支持单次勾选、倒计时和定时恢复混排。点击倒计时可展开剩余日历和时段，编辑入口在展开区。只使用当前时间和已有截止时间。下次启动加载，未构建、测试或重启。跨月、零点、展开拖动、勾选恢复、跨页同步和 AI 操作待实机验收。

[清单革命](../features/checklists.md)已接入全局页头、浮窗、AI 操作和统一检索。模板本机保存，勾选进度仅在工作台进程中保留。下次启动加载。本轮未构建、测试或重启。跨页续做、重开清空、Markdown 粘贴和 AI 操作待实机验收。

各功能页新增[页内 AI 操作](../features/daily-workflows.md#页内-ai-操作)，[习惯打卡](../features/habits.md)可指定卡片并按日期范围补记，也支持手动批量补卡。评分表、决策场景、速查卡点、句库和唤醒时段已接入对话工具。下次启动加载。本轮未构建、测试、重启或改动真实记录。待实机验收指定对象、跨周期补卡、历史核对和页面刷新。

「今天」顶部的[控制面板](../features/daily-workflows.md#控制面板)已接入「让 AI 安排」。文字或口述沿用工作台对话，日程写入 OpenTodo，倒计时、恢复与消耗经 `cb_panel` 写入现有卡片。下次启动加载。本轮未构建、测试或重启，语音识别、多项安排与追问、真实写入、跨天和休眠恢复待实机验收。

「随手用 → 减少决策 → 决策加权」已接入实时加权评分、本机保存、统一检索与页内 Codex 分析。下次启动加载，填写、保存与真实 AI 回复尚未实机验收。见[决策加权](../features/decision-guide.md#决策加权)。

「资料 → 笔记」新增[破立行记录](../features/daily-workflows.md#破立行记录)。支持套用模板、部分填写、保存本机 Markdown，以及重新打开补写反馈。下次启动加载，本轮未构建或实机验收。

「今天 → 学习资料」已接入本地文档选择和一键启动，见[日常操作](../features/daily-workflows.md#一键打开学习资料)。尚未重新构建、重启或实测启动窗口。

工具有效期已接入编辑、展示和检索，支持固定到期日和按时长计算。新版待下次启动加载，本批未构建或实机验收。见[工具有效期](../features/unified-retrieval.md#工具有效期)。

工作台已重启并加载多应用一次性提醒及 Codex 重试状态。已通过运行中的接口确认多个绑定同时保存，实际前台触发和上游重试仍待自然发生。

提醒、待办和工具箱已接到同一条处理流程。铃铛保留所在页面，提醒可直达明确绑定的待办，任务详情可就地使用工具、管理到点提醒、完成当前期并返回来处。旧消息按已存的关联能力显示。源码和说明已更新，本轮未运行测试或构建，未重启；桌面通知点击、弹窗返回和周期任务真实回执待实机体验。见[从提醒到完成一件事](../features/daily-workflows.md#从提醒到完成一件事)。

关系图谱已接入力导向拖动、邻居高亮、一至两层局部图和图内管理关联。默认范围随任务完成和工具归档更新，可按需查看历史；按来源显示实际读取故障。新版下次启动加载。本轮未运行测试、构建或浏览器验收，真实数据下的拖动、视野恢复和历史筛选待实机体验。见[关系图谱](../features/unified-retrieval.md#关系图谱)与[日常操作](../features/daily-workflows.md)。

资料迁入既有笔记、OpenTodo 和工具箱的数据路径已使用。笔记双链、分页、深链和本机独立网页入口待下次启动加载，见[日常操作](../features/daily-workflows.md)。

聊天图片已接入素材笔记、原图提醒和临时附件保留策略。下次启动加载。尚未实测模型分类、定时清理和桌面提醒。

Windows 前台应用感知已接入笔记、待办、托管事件和自然唤醒。下次启动工作台时加载，应用切换、合并提醒和点击回到原记录待实机验收。见[持续任务与事件](../features/continuous-work.md)。

首页恢复完整概览。拖延速查以可独立完成的子任务缩小范围，仍可查找本机资源、请 AI 安排、写回待办、改期和转交。相关偏好已写入开发规范与工作台 Agent 默认指令，见[功能档案](../features/procrastination.md)。待下次启动加载。

已完成一轮日常操作优化的源码：提醒已读／当天确认与撤销、事项快捷状态操作、自然日提醒频率、首页直接完成、待办改期与回收站、聊天排队／新话题／消息转存、搜索直达、笔记管理和工具标签／归档。Moraine 自动查询结果进入执行详情，设置同步外部变更。详见[日常操作与页面联动](../features/daily-workflows.md)。

本批未运行测试、类型／语法检查、lint、构建或浏览器验收，未重启工作台。此前的聊天排队、跨日确认撤销、OpenTodo 日期清除与回收站、搜索定位和界面布局仍待实机验收。任务编辑依据固定版上游 REST 源码实现，尚未调用真实编辑接口验证。

此前已接入 Moraine Home beta.17，首次启动及跨任务记忆读写待验收。见[Moraine 接入](../features/moraine.md)。

前批已加入后台任务的本轮终止按钮，仍待实机验收。

## 既有会话整理

已实现 Codex 会话用途命名与自动归档：

- 根据工作台保存的会话编号登记管理范围；主对话、自然唤醒、任务分别命名。
- 每日空闲检查；已替换或所属任务已完成／删除，且至少 7 天无活动的会话自动归档。仍需复用、暂停、阻塞和草稿任务会话保留。
- 设置页展示状态、统计和失败原因；归档保留原文，执行详情读取覆盖归档目录；已完成任务重新启用时恢复会话。

详见[保留与会话整理](../features/retention.md)。会话管理状态保存在本机 `desktop.json`，不提交源码仓库。

## 加载与证据

会话整理交付时未重启服务或执行真实命名／归档。实际侧边栏、归档恢复和 Codex 版本兼容性待验收。

此前按用户要求停止过后台启动的工作台，后续启动交给用户。不要根据旧 PID 或交接说明推断当前服务是否运行。

## 前批能力与约束

- `0fe2c10` 保存双通道、独立会话、持续进展、事件订阅、个人偏好与版本历史，见[持续工作](../features/continuous-work.md)。
- 先前业务补查已按用户要求取消，本批未手动重启该业务搜索。原周期调度按既有配置运行。
- 外部事件提供接收入口，未自动安装网站／设备连接器。浏览器协调覆盖 cb_browser / cb_maintenance，其他客户端独立。
## 存档边界

公开远端 `https://github.com/zhimaheiye/cyberboss.git`，个人 `origin/main` 普通提交推送。源码与通用文档可公开；真实聊天、任务、技能、路径、事件、偏好和凭据不提交。源码备份不覆盖运行数据，尚未配置数据异地备份。实际提交与推送结果以实时 Git 为准。
