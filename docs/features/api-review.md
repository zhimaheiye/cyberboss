# 主 API 任务复核与恢复范围

## 什么时候复核

API Key 模式的聊天、页面对话、托管执行和自然唤醒在形成最终草稿时，使用同一接口和模型独立复核一次。复核输入包含原始要求、部分上下文、工具参数与返回摘要、可恢复回执和答复。图片不再发送。记录过长时会截取，执行步骤最多保留最近 200 步。调用中断、未生成草稿、直接操作界面、到点提醒和外部执行本身不会触发这次请求。

设置提供关闭、核对并修订回复、同时自动纠错三档。未设置时取自动纠错。复核请求没有工具权限，沿用本轮时限。若需要补查，原执行器只使用复核选出的原有工具，消耗剩余执行次数。取消、任务定义变更或授权失效时停止修正。补查不再次触发复核。

## 如何看结果

- 展开执行详情可见复核意见、原稿（发生改稿或补查时）、用量与操作步骤。复核失败保留原答复和失败原因，不能据此推断任务成功。检查模式只改答复。后台直接改稿仅改通知文字，继续执行原有核验、冷却和通知规则。
- **精确文字修正**要求本轮成功回执、已写字段、唯一错误片段和原话中的替换文字，先读取当前值，写后逐字段比对。最多选最近 10 个目标，每字段一处。版本或原文变化时停止。
- **按回执撤销**只接受复核指出的本轮回执。原操作前后的状态、对象或版本须能匹配。撤销记录可在执行步骤中查看。多次连改造成快照失配时不覆盖后续变化。
- **补查与更正**要求引用原始指令，限定工具、动作与本轮写过的对象。先读对应对象，修改后再读同一编号。已完成补查仅说明取得回读，具体内容由主模型判断。无编号、无读接口、只有失败或未知效果、无法核对授权、未做过的新动作，只报告缺口。模型可能漏判，引用原文也不能证明语义完全一致。

## 按工具逐项列出

按工作台公开给模型的工具计数，枚举 action 各算一个入口，单用途工具算一个。内置 23 个工具 120 个入口，以下 OpenTodo 目录有 23 个工具 23 个入口，合计 **46 个工具、143 个入口**。OpenTodo 以实际服务返回为准。子操作、参数组合、临时撤销工具、用户专用接口和 Codex 私有工具不另计。表中所有入口的实际步骤都参与复核，能否自动更正取决于可用回执和读写能力。

| 工具 | 数量 | 入口 | 能做的修正与限制 |
|---|---:|---|---|
| cb_resources | 11 | schema、list、overview、get、history、save、observe、archive、saveView、saveTemplate、opportunities | 按版本改定义或恢复归档。事实为事件，不重复记入消耗。视图或模板要能读到原编号 |
| cb_goals | 5 | list、get、tasks、dialogue、save | 按版本纠正目标和关联，追问与小结仍只读 |
| cb_music | 3 | list、search、save | 按编号和版本改曲目，检索结果只作证据 |
| cb_life | 4 | list、record、edit、undo | 记录或编辑可凭回执恢复时段、计划、感受、范例和删除标记。删除范围内观测随快照还原，加密原帧每次最多暂存 32 MiB，缺失或超限时提示。已执行的 undo 无通用重做接口 |
| cb_wishes | 8 | list、saveFocus、endFocus、saveWish、deleteWish、draw、putBack、redeem | 误删、误抽取等可在版本匹配时恢复原状态 |
| cb_checklists | 7 | list、get、save、start、mark、restart、finish | 模板按版本改，当前轮次按回执恢复进度。删除模板仅限界面 |
| cb_workspace | 5 | list、save、add、edit、toggle | 按资源类型和编号更正日程、情境、矩阵、原因或句子，保留原版本约束 |
| cb_habits | 6 | list、period、history、checkin、range、save | 按习惯、周期与版本补查更正，批量结果须逐项核实 |
| cb_panel | 6 | list、countdown、recovery、spend、move、check | 可撤销本轮卡片创建、更新、扣除或勾选，位置调整需重新核对当前顺序 |
| cb_chat_image | 2 | keep、temporary | 没有独立回读接口，核对分类回执。已过期的原图无法凭文字恢复 |
| cb_foreground | 3 | list、set、remove | 按来源和对象恢复原应用关联 |
| cb_work | 5 | read、report、subscribe、emit、externalProgress | 进展按版本更新，订阅需能匹配编号。已发事件可能被消费，只查历史 |
| cb_verification | 1 | 核验尝试 | 追加式证据，不改写历史 |
| cb_retention | 3 | status、preview、request | 只查策略、预览或请求结果，清理需原有确认 |
| cb_recall | 3 | search、read、status | 只读检索，可补查来源 |
| cb_toolbox | 7 | list、get、save、related、link、review、quotas | 名称、描述、使用时机和限制可精确改字，其他修改按版本和编号；用户专属审核仍由用户确认 |
| cb_task_history | 1 | 任务历史 | 只读完成来源与回执 |
| cb_browser | 21 | navigate、find_tab、snapshot、find、read_page、wait、send_keys、mouse_click、click、fill、evaluate、screenshot、save_as_pdf、list_tabs、list_browser_tabs、attach_tab、close_tab、close_session、network、upload、cdp | 补查可列标签、读页面、查找、等待或截图。外部提交、上传、领取和删除的撤销取决于网站，工作台没有统一的事务回执 |
| cb_skills | 3 | list、read、save | 可读技能，保存须满足当前事项和草稿规则，历史执行证据保留 |
| cb_maintenance | 5 | policy、status、check、prepare_browser、diagnose | 补查策略、状态和诊断。更新或重启进程没有数据快照可还原 |
| cb_jobs | 4 | list、get、save、acknowledge | 按版本更正排期、说明与状态。处理历史保留，执行归属由用户切换 |
| cb_memory | 5 | list、search、read、create、write | Markdown 按实际文件名和旧正文精确改字，重命名和移入回收站未开放给模型 |
| cb_observe | 2 | list、append | 观测为追加式记录，核对来源并说明错误 |
| opentodo_ 读取 | 9 | list_projects、list_tasks、get_task、search_tasks、today_summary、list_notes、search_notes、get_note、list_workspaces | 只读，可按原对象查证 |
| opentodo_ 待办 | 6 | create_tasks、update_tasks、complete_tasks、reopen_tasks、move_tasks、schedule_tasks | 标题和说明可精确改字。误完成可按证据重新打开，项目和日期可补查后更改。周期任务需核对实际发生次。没有整条待办删除或从垃圾箱恢复工具 |
| opentodo_ 项目 | 2 | create_project、update_project | 列表回读后更新项目，未提供项目删除 |
| opentodo_ 笔记与评论 | 3 | add_comment、create_note、append_to_note | 服务未提供原文替换、删除或撤回，只核对内容并报告差异 |
| opentodo_ 提醒 | 3 | add_reminders、update_reminders、remove_reminders | 按提醒编号改时间。移除前需在本轮 get_task 取得所属任务，原参数完整且剩余提醒未变时可重建并回读，提醒编号可能改变 |

代码见 `src/desktop/api-agent.js`、`api-review.js`、`review-undo.js` 与 `tools.js`。执行记录和私密数据处理见[本机数据](local-data.md)。
