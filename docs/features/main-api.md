# 主 API 切换：Codex 订阅与 API Key 接口

## 用户目标

工作台主对话、自然唤醒和默认托管事项原本只能依赖本机 Codex 的 ChatGPT 订阅。现在可以在设置中切换到自备的 API Key + 接口地址，调用其他兼容 OpenAI Chat Completions 的模型；两套方式可随时来回切换，不必重装或清空既有记录。

## 已确定行为

- 「设置 → 主 API 与唤醒」顶部提供「Codex 订阅」和「API Key + 接口地址」两种方式。切回 Codex 时，在「Codex 订阅」视图的提示条内直接提供「立即切回 Codex 订阅」按钮，且表单提交按钮同步变为「保存并切回 Codex 订阅」；选择「API Key + 接口地址」时，明确区分上方工作节奏表单与下方 API 接口切换表单。执行中的回合不受影响。
- API 方式填写接口地址、可选 API Key 和主模型，并可调每轮模型请求次数（默认 12，上限 30）与单次输出上限（默认 4096 tokens）。「拉取模型」使用当前表单中的地址与密钥读取模型目录，不调用生成模型。模型选择器（主 API、Magpie、网络回退、托管事项共用）支持按模型 ID 或显示名称多关键词实时搜索和直接输入自定义 ID，统一以模型 ID 作为主显示名（显示名称仅作副标题），避免选中保存后名称跳变。
- 地址支持服务根地址或 `/v1`、`/v1/models`、`/v1/chat/completions` 形式；统一归一化到 `/v1`（OpenRouter 自动归一化到 `/api/v1`）。不接受带凭据或查询参数的地址。本机服务无需鉴权时可留空密钥。更换密钥直接输入新值即可覆盖，勾选「清除密钥」与输入新密钥互斥。
- 兼容 `/models` 与 `/chat/completions`（含 function tools 的串行工具回合）。主 API 使用工作台现有 MCP 工具集（不含 `cb_delegate`），与 Codex 模式共用同一份待办、事项、笔记与执行记录；不含 Codex 独有的本地 MCP、通用命令行、本地文件权限和 Moraine 记忆工具。
- 带图聊天需要所选模型支持图片输入；图片以 OpenAI `image_url` data URI 发送。后台事项沿用 JSON action 协议，超时和请求次数上限沿用设置。
- 切换方式时保留已填的接口、密钥与模型，方便再次切回。执行进行中不允许切换；密钥只保存在本机数据目录，不回显、不放入模型上下文，错误与工具日志做遮盖。
- 托管事项的「交给谁执行」仍包含主 Agent、自动与 Magpie；主 Agent 跟随当前主 API 选择。Codex 网络故障回退与恢复复核只在主 API 为 Codex 订阅时生效。

## 实现位置

- `src/desktop/main-api.js`：主 API 配置、版本校验、模型目录与生成请求。
- `src/desktop/openai-client.js`：与 Magpie 共用的 OpenAI 兼容地址归一化、请求与补全逻辑。
- `src/desktop/magpie-agent.js`：通用 API 工具回合执行器；`main: true` 时使用主 API 配置与完整工作台工具集，保留副 API 的受限模式。
- `src/desktop/agent-pool.js`：按主 API 模式选择执行器，记录 `routing.selected = main-api`，并统一管理模型列表、停止与视图。
- `src/desktop/app.js`、`src/desktop/server.js`：状态输出、`/api/main-api` 读写接口与执行生命周期。
- `web/src/MainApiSettings.jsx`、`web/src/Settings.jsx`：设置页切换与表单；`web/src/Jobs.jsx`、`web/src/RunProgress.jsx`、`web/src/MagpieSettings.jsx`、`web/src/StartActions.jsx` 同步展示主 Agent 名称。

## 历史与未验证范围

2026-12-25 接入主 API 切换。已用本机 mock OpenAI 兼容接口验证配置保存、地址归一化、密钥不回显、模型目录拉取、工具调用回合与 AgentPool 路由；已检查后端 JS 语法与前端 JSX 转换。未在工作台重启加载，未运行项目测试、构建或浏览器交互验收，未调用真实第三方模型。实际模型兼容性、图片输入、工具调用稳定性、取消与长任务行为待实机验收。
