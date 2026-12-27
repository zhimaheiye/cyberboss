# 主 API 与事项归属

「设置 → 主 API 与唤醒」提供 Codex 订阅和兼容 OpenAI Chat Completions 的 API Key 接口两种方式。一次只选一种。聊天、自然唤醒、后台作业、监控、机会式事项和安排建议共用此选择。运行中不能更换渠道、密钥或模型。失败时保留执行记录，工作台不会委派另一模型。

## 接口设置

1. 输入根地址、`/v1`、`/v1/models` 或 `/v1/chat/completions` 地址。OpenRouter 自动使用 `/api/v1`。地址不能携带凭据或查询参数。
2. 录入密钥，免鉴权的本机服务可留空。新密钥优先于清除选项。更换地址时旧密钥不会自动跟随。拉取模型只读取目录，允许搜索模型 ID、显示名或直接填写自定义 ID。
3. 保存接口并切换。工作节奏和复核在上方表单单独保存。切回订阅保留本机接口配置。密钥存放在本机 `main-api/settings.json`，不会回显。

API Key 模式按轮串行调用工作台工具，默认最多 12 次执行请求，上限 30 次，单次默认输出 4096 tokens。任务材料和实际使用的工具结果会发给该接口，带图聊天需支持图片输入。此模式仅提供工作台 function tools。Codex 订阅另有自身的 MCP、命令行和 Moraine 权限。

API Key 模式默认开启[任务复核](api-review.md)。同一接口另发一次独立的核对请求，补查使用剩余执行次数。订阅模式沿用 Codex 会话，不调用此接口复核。

生活时间线可单独允许主 API [判断整段活动](personal-activity-plan.md)。只在 API Key 模式按需发起独立的无工具请求，输入为固定活动和设备类别、相对时间、切换与媒体等标记。不会使用聊天上下文、图片或原始标题。此功能默认关闭，开启后可能产生额外费用。

## 事项迁移

原自动和主执行者统一为 main，保留状态、定时和下次运行时间。旧数据若强制指定已停用的副模型，转为 external 仅跟踪，以免默默换用其他渠道。到点提醒由本地时钟直接发送。其他事项由用户手动选择「外部 Agent 跟踪」，详见[进展登记和事件处理](continuous-work.md)。历史路由仍可在旧执行详情查看。

实现入口为 `src/desktop/main-api.js`、`openai-client.js`、`agent-pool.js`、`api-agent.js`、`jobs.js` 和 `work-state.js`。前端见 `MainApiSettings.jsx`、`ApiModelField.jsx`、`Settings.jsx`、`Jobs.jsx` 和 `WorkDetail.jsx`。
