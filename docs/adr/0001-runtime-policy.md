# ADR：0.3.0 运行策略层与统一状态页

- 日期：2026-12-31
- 状态：已采纳
- 基线：0.2.5 / `0dabe8e`
- 关联：[0.3.0 进度](../current/0.3.0-progress.md)

## 1. 背景

0.2.5 的能力覆盖已经完整，但策略归属和 UI 仍按上游模块拼接：

- Community `tuning.json` / `/dsh-purge/boost` / `/dsh-purge/compaction-guard` / `/dsh-purge/hooks-deny`；
- Safe3 各设置文件 / `/dsh-purge-plus/safe3`；
- 状态页分别渲染「会话容错」「Safe 3.0 增强」「权限补丁」等分散区域。

`17-upstream-ownership-adr.md` 写了「一个能力一个 owner」，但实现层没有统一执行点；重叠能力会出现两个开关或隐含优先级。用户需要理解上游历史，无法一眼看到当前生效策略。

## 2. 决策

### 2.1 一个能力一个 owner，一个统一出口

新增 `runtime-policy` 深模块，只覆盖状态页运行策略能力，不抽象 redteam、提示词、备份、更新器。

接口：

```js
readPolicy(home, ctx) -> { groups, capabilities, effective, summary }
applyPolicyChange(home, { id, value }) -> { ok, changed, state }
```

- 现有设置文件仍是唯一存储，不新增第二份状态文件。
- Safe3 设置写入统一到 `/dsh-purge-plus/policy`；旧 `/dsh-purge-plus/safe3` 的 POST 写入口在 0.3.2 退役（410），GET 只读快照、`/safe3/lexicon-test` 与 `/safe3/prompt-history` 保留。Community 旧路由保留为兼容入口，读写各自原有 settings 文件；与统一 policy 共用存储，但互斥/依赖校验只在统一入口强制。
- UI 通过统一接口读取/写入，不再直接拼多个端点。

### 2.2 互斥与依赖

- **同槽互斥**（拒答重试引擎、压缩保护模式）：优先用单选/分段控件，从根上避免两个都亮。
- **保留双开关的互斥**：后台写入时原子关闭另一方，返回 `changed`，UI 显示明确提示。
- **依赖项**：UI 置灰并说明原因；后台校验非法组合。
- **顺序级联**（同轮重抽 → 自动回退 → 异常中断继续）：不是互斥，保留并显示各自职责与预算。

### 2.3 能力归属（首版）

| 能力 | 权威 owner | 说明 |
|---|---|---|
| 权限补丁总闸、Hooks deny、上下文管理、去宿主指纹 | Community | 执行边界 |
| 交付提醒、任务重构、目标归一、词表转写/信封、历史清洗、会话自适应 | Safe3 | 请求改写 |
| 新会话默认 Off | Community | 仅影响新会话 |
| 后台自动编排 | Safe3 `thinking-effort` | 只降档，不覆盖用户显式 `off/minimal/max` |
| 拒答重试 | Safe3 `refusal-resample` 主，Community 旧版为备选 | 三选一：Safe3 / 旧版 / 关闭 |
| 自动回退 | Safe3 `rollbackResend` | 与重抽先后级联；跳过 `max-tokens` 截断 |
| 压缩保护 | Community `compactionGuard` | 三选一：关闭 / 仅记录 / 自动兜底 |
| 异常中断继续 / 请求错误重试 | Community `continue-retry` | 高级区；与自动回退按失败类型分工 |
| 成品自动落盘 | Safe3 `auto-file` | 只保存 `delivered` 完整交付，拒绝失败/降级形态 |

### 2.4 UI 分组

四张卡 + 折叠诊断：

1. 执行与上下文
2. 请求与推理
3. 失败恢复
4. 交付与记录
5. 诊断与维护（折叠）

顶部显示当前生效策略摘要；高级子项折叠；生效方式统一标注「立即 / 新会话 / 需应用并重启」。

### 2.5 测试与文档

- 测试：`node:test` + `node:assert/strict`，按 unit/contract/integration/host 分层；能力契约测试自动覆盖 registry；`verify.mjs` 只做编排；断言数基线退出，改用 test manifest + 关键 mutation。
- 文档：`docs/current`（当前事实）、`docs/adr`（决策）、`docs/generated`（生成物）、`docs/history`（归档）；能力矩阵/测试清单/上游锁由机器生成，不再手写同步。

### 2.6 上游接入

`upstream.lock.json` + `scripts/upstream.mjs`：

```text
fetch -> diff -> triage -> decide -> integrate -> build -> test -> docs -> verify --full
```

新上游能力必须进入决策表（adopt/adapt/defer/reject/upstream-only），并登记 owner、UI 控件、冲突、迁移、测试、文档。重叠能力沿用既有 capability id，不出现第二个 UI 开关。

## 3. 非目标

- 不重写 `vendor/community`、`vendor/safe`。
- 不重写宿主注入、redteam、提示词编辑器、更新/备份。
- 不把全部设置迁入新数据库；不删除旧设置文件。
- 不为了行数降低功能覆盖或删掉唯一守卫；只删除重复 oracle 与补丁式流程。

## 4. 后果

- 正面：用户只面对能力和生效状态；互斥/依赖由后台保证；上游同步有章法；测试/文档可维护。
- 代价：需要一次双跑迁移和 UI 替换；旧接口需保留一段时间兼容。
- 风险控制：先只读镜像对账，再切写入；最后替换 UI；每阶段落盘留痕。
