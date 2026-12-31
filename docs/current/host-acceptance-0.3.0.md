# 0.3.0 真实宿主验收记录

- 日期：2026-12-31
- 候选包：`dist/dsh-purge-plus-0.3.0.tgz`
- 本机 DSH：`0.4.0-rc.2`
- 结论：**Web 真实宿主通过；Desktop 候选版待验收**（当前运行中的 Desktop 仍为 0.2.5，未在会话中重启）。

## Web 真实宿主

隔离环境：

- `DSH_HOME=/tmp/dsh-purge-030-smoke`
- profile `smoke` 从 shipped `web` 模板创建
- `dsh plugin --profile smoke add dist/dsh-purge-plus-0.3.0.tgz` 安装成功，版本 `0.3.0`
- `dsh --profile smoke --no-open --port 0` 启动，地址 `http://127.0.0.1:54335/`

页面证据：

- 状态页显示 `0.3.0`、DSH `0.4.0-rc.2`、磁盘写入计数 `95/95`、`本次启动已核对，磁盘写入完整`。
- 运行策略四张卡均出现：执行与上下文、请求与推理、失败恢复、交付与记录。
- 顶部摘要初始为：
  - `拒答重试：Safe3 同轮重抽（4 次）`
  - `自动回退：关`
  - `压缩保护：关闭`
  - `推理：新会话 Off 关；自动编排 开（前 2 次 low）`
  - `交付：提醒 开 / 落盘 开`
- 点击「旧版单次重试」：选中态切到该按钮，提示「已保存（立即生效）」，摘要变为 `拒答重试：旧版单次重试`。
- 点击压缩保护「自动兜底」：选中态切到该按钮，摘要变为 `压缩保护：自动兜底`。
- 恢复「Safe3 同轮重抽」与压缩保护「关闭」后，摘要回到初始状态。
- 「新会话默认 Off」在 Web 实例中置灰，并显示「当前实例没有使用本机桌面配置，未读写其他实例」。

接口证据（页面内 `fetch`）：

| 路径 | 状态 | 结果 |
|---|---:|---|
| `/dsh-purge-plus/policy` | 200 | `ok:true`，`engine:"safe3"`，`compaction:"off"` |
| `/dsh-purge-plus/safe3` | 200 | 返回 Safe3 设置快照 |
| `/dsh-purge/boost` | 200 | 返回 Community 兼容设置 |
| `/dsh-purge/compaction-guard` | 200 | 返回 `mode` 与 `fallbackAvailable` |
| `/dsh-purge/hooks-deny` | 200 | 返回 hooks 配置 |

收尾：临时 Web 宿主已停止，端口 `54335` 已关闭，`/tmp/dsh-purge-030-smoke` 已删除。

## Desktop 状态

- 当前运行中的 DeepSeek Harness Desktop 进程 PID `46794`，DSH `0.4.0-rc.2`。
- desktop profile 已安装插件版本为 `0.2.5`（`dsh plugin --profile desktop list`）。
- 未在本次会话中切换或重启 Desktop：该应用正在承载当前会话，重启会中断验收上下文。
- 因此 **0.3.0 的 Desktop 真实界面验收未完成**；需要在允许重启 Desktop 时，用候选包更新 desktop profile 后复核策略面板与旧接口，再记录结果。
