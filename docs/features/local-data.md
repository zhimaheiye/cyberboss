# 本机数据与迁移

用户在日常工作台与外部 Agent 中维护同一份本机资料。外部整理先看这份说明，遵循用户指定的范围。不要将整库、备份、命令输出或计划上传到公开仓库。阅读单项资料时仅取必要字段，避免读取凭据。

## 定位资料

在项目根目录运行 `npm run data -- schema`，输出实际配置目录、计划格式、操作名及字段。脚本入口为 `scripts/desktop-data.js`，需要项目的 Node 环境。使用自定义路径时，命令行与服务要使用相同的环境变量。设置 → 本机数据显示运行中的目录和手动重读入口。说明副本位于数据目录的 `CYBERBOSS-DATA.md`，主文档在 `docs/features/local-data.md`。

默认工作台目录为 `data/desktop`，可用 `CYBERBOSS_DESKTOP_DIR` 覆盖。下表路径均相对此目录。文件按需创建，缺失时先看对应模块的初始结构。源码入口在 `src/desktop/`。

| 主文件 | 结构与处理约定 |
| --- | --- |
| memory/*.md | 顶层 UTF-8 笔记。正文可直接改，文件名是引用标识，改名或合并用批处理。回收站在 memory/.trash |
| chat-images/ | 消息原图，按图片 ID 引用。有保留期限的附件需保留图片与笔记的关联 |
| toolbox.json | tools 与 links。工具有 id、version、title、locator、tags、aliases、quotaIds。关联用 fromRef、toRef、版本、证据与历史，引用为来源类型加冒号和 URL 编码的 ID |
| goals.json | items 内每项目标有 id、version、title、steps。步骤 id、taskIds、未建任务的 requestId 要保留。多个目标可共用待办 |
| opentodo/ | OpenTodo 管理的 SQLite、WAL、共享内存及附属文件。待办、日历、完成状态经 opentodo_* 工具修改，禁止只复制运行中的主库。工作台的完成证据随 desktop.json 保存 |
| habits.json | revision、habits。每项有 version、plans、pauses 和按周期起始日索引的 entries，打卡和设置分别有版本 |
| resources.json | items、views、templates。toolIds 指向工具，relatedIds 指向其他资源，quotaBindings 绑定账号，events 保留事实。resource-event-state.json 保存事件基线 |
| quotas.json | 设置、手填额度、自动快照与受保护字段。账号及授权通过设置页管理，勿直接改密钥、身份或自动快照 |
| music.json | items 内有 id、version、歌名、歌手、分组、备注及视频编号和分集。music-search.json 的本地路径换机后复核 |
| wishes.json、checklists.json | 愿望按 revision 保存 focuses、wishes、drawnId。清单模板在 items，临时勾选进度只在进程内 |
| answer-book/library.json | entries、favorites、sources，导入以分组和规范化正文去重 |
| decision-guide/、procrastination/ | guide.json 的 scenarios、matrices.json 的 items、playbook.json 的 reasons，保留 revision 及历史与原始资料 |
| desktop.json | 聊天、托管事项、执行记录、观察、订阅、提醒、控制面板和敏感设置。在线只接受 observations、panelItems、panelManualOrder 的独立修改。其他字段通过工作台工具或停服处理 |
| foreground-links.json、wake-queue.json | 前台应用引用与待执行队列。前者按 source、id 关联，队列由服务独占，切勿重放已产生副作用的动作 |
| life/ | segments、plans、sleep、examples、undo、tombstones、sources 各为 JSON，observations.jsonl 为采样流水。保留人工标记和删除记录。frames 为加密临时材料，禁止外发。固定来源 vegila、health 由服务配置，旧选择字段忽略 |
| search/ | settings.json 含接口设置与密钥，vectors.json 为派生索引。批量迁移后可按需在检索设置更新索引，留意所配置接口的数据发送范围 |
| endpoint.json、opentodo-credentials.json、main-api/、旧 magpie/、*.dpapi | 服务令牌、登录信息或受当前用户保护的材料。旧副模型目录已停用，仍可能有密钥。只在本机私密保存，换机后可能需要重新授权。endpoint.json 由服务启动生成 |

生活时间线沿用原格式与记录 ID。`life/sources.json` 的 `activityInference` 为可选布尔值，默认关闭。`activityLabels` 可将固定类别映射到只在本机匹配的关键词数组，例如 `{"学习":["练习题"]}`。不要把个人关键词提交到仓库。修改会随来源配置重新加载。`observations.jsonl` 新增页面类别 `page`、切换标记 `switched`，本机识图可补充 `analysis.shared_viewing`。`segments.json` 的 `deviceEvents` 保存设备活动证据，首段可带派生的 `interpretation`（范围指纹、截至时间、片段数、推测）。这些字段均可缺省，随私人备份保留。修改原段后失效的推测不展示。页面与 `cb_life list` 返回有效分组。迁移时复核整段判断开关及目标主 API。详见[活动记录](personal-activity-plan.md)。

`desktop.json` 由服务单写。任务的 `executor` 取 main 或 external，外部负责人在 `externalAgent`。以事项 ID 关联 `workStates` 和 `workEvents`，通过事项详情或 `cb_work externalProgress` 更新，保留版本检查与历史。设置 `settings.apiReview` 控制 API 复核，执行的 `apiReview` 可能含原答复和修正依据，按私密材料备份。撤销用的本轮快照仅存内存，跨进程恢复需使用本机备份或业务系统的历史。迁移前保存原文件，离线回退时一并还原对应版本的工作台数据。

Moraine 长期记忆默认单独在 `data/moraine`。若指定了工作台目录，默认为其下的 `moraine`，可另用 `CYBERBOSS_MORAINE_DIR` 覆盖。主文件为 beta-store.json，写入使用 Moraine 管理接口。Codex 原始会话、系统环境变量、外部 MCP 配置、浏览器状态、外部笔记库、外链文件与其他应用数据库不在本备份内。

时间线的应用与项目线索属于私密明文。`life/observations.jsonl` 可含进程、窗口提取的 `localSubject` 和本机识图的 `analysis.localSubject`。`life/segments.json` 的 `deviceEvents[]` 可含 `localApp`、`localSubject` 和快照时刻 `observedAt`。旧记录缺少字段时回退到现有线索。上述文件和 `undo.json` 中的历史快照一起私下备份和恢复。原记录 ID 不变。精简回顾 `review` 按查询生成，`first` 和 `count` 对应当时列表中的首条 ID 和连续条数。编辑前重新读取列表。工具用 `cb_life summary` 获取不含本机名称字段的回顾。

## 工作台运行时

- 普通笔记正文和常用业务文件可外部编辑。先读最新版，保留未知字段、ID 与历史。写到同目录临时文件，核对原件未变化后再原子替换。不要多方同时编辑同一文件。
- 工作台约每 3 秒检查一次，写请求前也检查托管 JSON。笔记列表、目标、习惯、清单、工具、资源、额度、歌单、愿望、句库、决策、速查、前台关联、生活时间线按相应版本刷新。表单草稿需自行合并。索引、授权、任务服务与后台队列不做通用热重载。
- 改已有记录时递增对应 version 或 revision。运行中对部分漏改版本的条目自动补增。外部修改的活动段和睡眠按人工编辑保留。旧时间线快照不能撤销覆盖此后的在线外部编辑。
- 文件结构异常、整份 JSON 被移走、写入前发现变化会提示并拦截覆盖。恢复有效文件后重新读取。若主文件冲突，停止继续编辑，退出工作台后对照原件、私有备份和 conflicts/ 中可能保存的运行态副本人工合并。不要直接覆盖其中一方。
- 外部直接移动笔记或修改 ID 无法可靠推断映射。多文件操作使用下方批处理。不要直接编辑运行中的任务状态、原始采集缓存和凭据。

## 集中整理

在私有目录编写 UTF-8 JSON 计划。下面仅演示结构，文件名和内容按实际资料替换。

```json
{
  "version": 1,
  "operations": [
    {"op":"note.rename","from":"旧标题.md","to":"新标题.md"},
    {"op":"note.write","name":"索引.md","text":"整理说明"},
    {"op":"tool.save","input":{"id":"已有工具ID","version":3,"tags":["资料"]}}
  ]
}
```

1. `npm run data -- duplicates` 查找内容完全相同的笔记和同入口、同名的未归档工具。工具仅为候选，需判断用途和版本。
2. `npm run data -- preview 计划.json` 在私有暂存副本上按顺序执行，返回影响文件、引用数量和预览编号。首次新增记录的 ID、时间戳以应用回执为准。
3. 应用前退出工作台及其托管服务，保留独立备份。若退出时文件有变化，重新预览。执行 `npm run data -- apply 计划.json 预览编号`。计划或受检原件变化会拒绝写入。
4. `npm run data -- rollback 批次编号` 在受影响文件仍与该批结果一致时回退。原件和清单位于 .changes/批次编号/。多文件逐个替换，失败尝试回退。意外中断留下 .batch-pending.json 时先运行 `npm run data -- recover`。若已有第三方修改，保留现场逐文件合并。
5. 确认没有待恢复批次后再启动工作台。批次、冲突副本和备份均含私有资料，按个人保留策略管理。

笔记写入已有文件需给出 expectedText 原文。note.dedupe 仅合并相同正文，note.merge 将来源正文追加到目标，两者移除来源并保留批次原件。note.rename 和合并维护工具关联、工作订阅、前台应用与图片引用。tool.merge 需 from、to、fromVersion、toVersion，合并标签、别名和额度引用，保留目标的主描述、入口和约束，归档原工具，迁移关联、订阅与资源引用。自关联或重复边须先处理。自由文本、Markdown 链接和外部应用内部引用需另行核对。

其他操作见 schema 的 actions，input 沿用业务模块字段。修改传当前版本。goal.save 可整理目标和已有步骤，离线不会创建待办或新增未经核对的待办引用。新关联通过工作台确认。批处理不执行支付、领取、后台任务或自动外发。

## 私有备份与恢复

- 退出工作台、OpenTodo、Moraine 并停止其他写入。运行 `npm run data -- backup 全新私有目录`。备份是包含 desktop、可用的 moraine 及 manifest.json 的普通目录，未额外加密。放在受保护的位置，不放进公开仓库。排除生活采集的临时画面及其密钥、临时写入文件、进程占用标记、服务端点和 Moraine 虚拟环境。未识别的画面不随库迁移。
- `npm run data -- verify 备份目录` 核对文件集合、大小与 SHA-256。清单用于发现损坏，恢复仅使用自己信任的备份。失败的 .partial-* 暂存目录可能含敏感信息。
- `npm run data -- restore 备份目录 全新恢复目录` 先核对清单，复制并复核后发布新目录，原库保持不动。按输出在启动环境设置 CYBERBOSS_DESKTOP_DIR 和 CYBERBOSS_MORAINE_DIR。若使用长期记忆，在同一环境执行 `npm run moraine:install` 重新安装依赖。
- 首次切换前核对旧实例已退出、调度和在途操作、设备授权、文件订阅、插件及脚本的绝对路径。需要时先离线调整路径或暂停自动任务。迁移后用新环境启动，核对主要记录与引用。保留原库直到确认切换成功。

### 后台事项与浏览器产物

托管事项的定义、核销、进度与通知保存在工作台 desktop.json 和任务技能目录。导入历史来源只作为追溯，不是状态来源，不要求外部仓库写回。API Key 浏览器的截图/PDF 使用工作台数据目录 browser-artifacts 下的独立文件名，不允许任意外部文件上传或指定本地输出。产物不提交源码仓库；如需迁移保留的文件，可由用户自行备份目录。
