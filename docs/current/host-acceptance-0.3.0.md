# 0.3.0 真实宿主验收记录

- 日期：2026-12-31
- 候选包：`dist/dsh-purge-plus-0.3.0.tgz`
- 本机 DSH：`0.4.0-rc.2`
- 结论：**Web 真实宿主通过；Desktop 0.3.0 已加载并收集到 UI 反馈；0.3.1 已安装，待重启复验**。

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

## 0.3.1 UI 修订候选（Web 真实宿主）

针对用户重启 Desktop 0.3.0 后反馈的 5 项 UI 问题，构建 0.3.1 候选并在隔离 Web profile 复验：

- 环境：`DSH_HOME=/tmp/dsh-purge-031-smoke`，profile `smoke`，DSH `0.4.0-rc.2`，插件 `0.3.1`。
- 页面显示 `Plus 0.3.1`、磁盘写入 `95/95`、运行策略 4 张卡与 5 个状态胶囊。
- 状态胶囊圆点计算色为 `rgb(37, 99, 235)`（`#2563eb`），5 个胶囊在 1800 宽下为 5 列。
- 1800×1052 视口下，策略项为 4 列网格；展开「请求与推理（17）」「失败恢复（10）」后仍为多列紧凑卡片，不再单列纵向堆叠。
- 拒答重试引擎按钮为「Safe 版同轮重抽」「Community 版单次重试」「关闭」。
- 切换引擎后摘要与禁用原因同步：选 Safe 时显示「拒答重试引擎需选择：Community 版单次重试」；选 Community 时显示「拒答重试引擎需选择：Safe 版同轮重抽」；「每会话回退预算」显示「需开启“自动回退”」。
- 页面文本中不存在旧原始提示 `需要 refusal.engine=` / `需要先开启 rollback.auto`；操作后已恢复默认引擎。
- 收尾：临时 Web 宿主已停止，端口 `57373` 已关闭，`/tmp/dsh-purge-031-smoke` 已删除。

## Desktop 状态

- 用户重启后，Desktop 0.3.0 已加载并反馈 5 项 UI 问题（状态点颜色、宽屏布局、高级项展开高度、引擎标签、依赖提示文案）。
- 0.3.1 已安装到 desktop profile：`dsh-purge-plus@0.3.1`，依赖指向 `dist/dsh-purge-plus-0.3.1.tgz`；安装目录 284 个文件与 `dist/build/package` 逐字节一致。
- **0.3.1 的 Desktop 重启复验尚未完成**；当前运行进程仍是重启前加载的 0.3.0。
