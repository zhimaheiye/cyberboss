# AI 额度

入口在工具箱的「AI 额度」。可按账号看剩余量、重置和到期时间。添加或编辑工具时，在「引用 AI 额度」勾选一项或多项。每项额度可以被多个工具共用，工具详情也能刷新相应来源。

## 来源与设置

| 来源 | 数据与操作 |
| --- | --- |
| ChatGPT · Codex | 使用本机 Codex 的 ChatGPT 登录，读取 [App Server](https://learn.chatgpt.com/docs/app-server) 的 `account/read` 和 `account/rateLimits/read`。按实际窗口时长显示剩余比例与重置时间，覆盖 Codex 主额度。订阅到期优先用手填日期，缺省时尝试读取邮箱、套餐匹配的本机 ID token 中的 `chatgpt_subscription_active_until`。它是本机记录，可能滞后；当已成功取得实时额度窗口且本机记录早于本次读取时间时，不判定为已到期，界面提示「本机记录已滞后，可点设置手填」。缺失时显示未知，不使用令牌失效时间。切换登录邮箱后清除上一账号的别名和手填日期。 |
| DeepSeek 官方 API | 点卡片设置填写密钥，或在工作台进程环境中配置 `DEEPSEEK_API_KEY`。仅读取[官方余额](https://api-docs.deepseek.com/api/get-user-balance/)，分币种显示总额、赠金和充值。赠金到期日手填，赠金到期不影响充值余额。 |
| Antigravity | 原生接入 Google OAuth PKCE 登录、Windows DPAPI 凭据加密与代理感知的 Cloud Code 额度读取，无需单独打开 Quota Deck。支持多账号直接连接、重新授权、停用／启用和在卡片上一键移除；重授权按 `ag-<hash>` 账号 ID 与邮箱自动去重，避免重复卡片。当 `retrieveUserQuotaSummary` 未返回 Gemini 组时，自动从 `fetchAvailableModels` 聚合出实时 Gemini 剩余比例并置顶展示（位于 Claude+GPT 之前）。若本机存在旧版 Quota Deck `antigravity-accounts.dpapi` 且 CyberBoss 尚未创建新存储，首次读取会自动迁移；OAuth 客户端信息通过环境变量（`CYBERBOSS_ANTIGRAVITY_CLIENT_ID` / `CYBERBOSS_ANTIGRAVITY_CLIENT_SECRET`）或本机 DPAPI 文件 `data/desktop/antigravity-oauth-client.dpapi` 配置，不写入公开源码。 |
| Gemini 网页 | 沿用 Quota Deck 浏览器扩展和本机消息桥。刷新读取最近一次网页推送，工作台不操控浏览器。长时间未推送时，在装有扩展的浏览器中打开或刷新 Gemini。 |
| 手动自定义 | 「手动添加」可创建多个账号，每项可设多个窗口。单位留空时填剩余百分比，填单位时录入剩余量与总量。所有额度卡片右上角与设置弹窗均提供删除／移除按钮：工作台手动条目与 Antigravity 账号直接删除，其他外部来源（如 Deck 手动条目、Gemini 网页、Codex、DeepSeek）移除后移入页面底部「已隐藏」栏并可随时一键恢复；若仍被资源中心或工具引用，确认时可一键解除关联并移除。 |

打开首页「今天」、个人资源中心（含总览及各分页）、工具箱或工具详情时均会按需自动刷新（5 分钟冷却，页面可见时每 5 分钟检查一次），支持在个人资源中心顶部和「AI 额度」页手动刷新。Agent 通过 `cb_toolbox`（`quotas`）或 `cb_resources`（`list` / `overview` / `opportunities` / `get`）读取前也会自动刷新到期的额度来源（最多等待 15 秒；`cb_toolbox` `quotas` 传 `refresh: true` 可强制刷新）。不会调用模型生成内容。读取失败保留上次读数并标明状态。Gemini 超过五分钟、其他自动来源超过十五分钟视为过时，手动条目保留实际记录时间。手动数据跨过重置时间后需更新。

同组有任一限制用完或经过重置时间，该组暂停推荐。Antigravity 区分模型组。仅对有可用余额或窗口、且有已知时间的条目，按下次重置、订阅到期或有余额的赠金到期中最近的时间排序。手填日期按北京时间当天零点计算。工具自身有效期与账号订阅分别维护。建议只帮助选择，不改变模型、计费、路由或登录。

## 本机读取组件

`scripts/quota-deck.rs` 是在兼容的本机 Deck 源码树内构建的 Rust example。依赖该版本已有的多账号、网页桥接和手动条目实现。组件不启动托盘，按指定来源输出卡片字段，不输出登录材料、账号原始 ID、手动备注或上游错误原文。原软件、授权和生成的二进制均保留在本机。

默认两个项目同级，进入 CyberBoss 根目录后可按下列步骤首次生成组件。已存在的 example 须先确认是对应副本，更新时只同步该文件。

```bash
mkdir -p ../ai-quota-deck/src-tauri/examples
cp -n scripts/quota-deck.rs ../ai-quota-deck/src-tauri/examples/cyberboss_quota.rs
cd ../ai-quota-deck/src-tauri
CARGO_BUILD_JOBS=1 cargo build --release --locked --example cyberboss_quota
```

默认使用旁边的 `ai-quota-deck/src-tauri/target/release/examples/cyberboss_quota.exe`。可用 `CYBERBOSS_QUOTA_READER` 指定受信任的本地程序路径。该组件不可用时，Codex、DeepSeek、工作台手动条目可独立使用。

## 数据边界

- `src/desktop/antigravity-oauth.js` 负责 Antigravity 原生 OAuth 授权、Windows DPAPI 账号与客户端配置存储、系统代理探测及额度查询；`src/desktop/quota-readers.js` 负责各来源读取，`quotas.js` 负责快照、设置、时效和排序，`web/src/Quotas.jsx` 提供面板、卡片快捷操作、选择器和工具详情组件。
- `quotas.json`、`antigravity-accounts.dpapi` 与 `antigravity-oauth-client.dpapi` 仅存本机工作台数据目录。手填密钥与 OAuth 凭据均用 Windows DPAPI 当前用户保护，页面只读取配置来源。更换设备或 Windows 用户后需重新填写或授权。订阅、标签、快照、授权及密钥均不进入公开仓库。
- `toolbox.json` 只引用 `quotaIds`。浏览器通过本机 `/api/quotas` 读取、刷新和管理设置。Agent 通过 `cb_toolbox` 的 `quotas` 读取额度摘要（自动刷新过期来源，支持 `refresh: true` 强制刷新），含用户设置的别名，不附带 Deck 账号标签或密钥。
