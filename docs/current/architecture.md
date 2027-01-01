# 当前架构

## 运行策略层

状态页的运行策略统一经过 `overlay/files/lib/runtime-policy.js`：

- `readPolicy(home, ctx, options)` 解析现有设置文件，返回 `groups / capabilities / effective / summary`；
- `applyPolicyChange(home, {id, value}, options)` 写入并强制互斥/依赖，返回 `changed` 与最新状态；
- HTTP 统一入口：`GET/POST /dsh-purge-plus/policy`（`overlay/files/lib/safe3/routes.js`）；
- 现有设置文件仍是唯一存储，不引入第二份状态。

状态页由 `overlay/snippets/runtime-policy-panel.js` 渲染四张卡：执行与上下文、请求与推理、失败恢复、交付与记录。旧的权限/容错/Hooks/Safe3 状态控件不再渲染；Safe3 设置写入只走统一接口，旧设置 POST 返回 410，只读快照、词表自测与提示词历史端点保留。

## 能力归属

- 执行边界：Community（权限补丁、Hooks deny、上下文管理、去宿主指纹）。
- 请求改写与交付：Safe3（交付提醒、任务重构、词表/信封、历史清洗、自适应、自动落盘）与 Community（新会话默认 Off）。
- 失败恢复：拒答重试引擎单选（Safe 版同轮重抽 / Community 版单次重试 / 关闭）；自动回退由 Safe3 `rollbackResend`；压缩保护三态由 Community；异常中断继续由 Community。
- 运行期守卫：`safe3RefusalResampleActive` 要求 `resampleMax > 0`；`thinking-effort` 只降不升；`auto-file` 只保存 `delivered`；`auto-rollback` 跳过 `max-tokens` 截断。

完整能力表见 [generated/capabilities.md](../generated/capabilities.md)。

## 非目标

不改 `vendor/`，不重写宿主注入、redteam、提示词编辑器、更新/备份。
