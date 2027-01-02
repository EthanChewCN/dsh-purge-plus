# dsh-purge-plus 文档导航

| 目录 | 用途 |
|---|---|
| [current/architecture.md](current/architecture.md) | 当前架构、运行策略层、能力归属 |
| [current/testing.md](current/testing.md) | 测试分层、入口、manifest |
| [current/upstream.md](current/upstream.md) | 上游更新流程与决策规则 |
| [current/0.3.0-progress.md](current/0.3.0-progress.md) | 0.3.0 重构计划与进度 |
| [current/host-acceptance-0.3.0.md](current/host-acceptance-0.3.0.md) | 0.3.0 真实 Web/Desktop 验收记录 |
| [current/0.3.2-cleanup-plan.md](current/0.3.2-cleanup-plan.md) | 0.3.2 轻量化清理计划与范围 |
| [current/0.3.2-cleanup-ledger.md](current/0.3.2-cleanup-ledger.md) | 0.3.2 清理台账与体积对比 |
| [current/0.3.2-progress.md](current/0.3.2-progress.md) | 0.3.2 执行进度与验收记录 |
| [current/host-acceptance-0.3.2.md](current/host-acceptance-0.3.2.md) | 0.3.2 真实 Web/Desktop 验收记录与当前候选状态 |
| [current/0.3.4-audit-fixes.md](current/0.3.4-audit-fixes.md) | 0.3.4–0.3.5 全量审计、修复与原班复验记录 |
| [current/0.3.6-upstream-1.9.14.md](current/0.3.6-upstream-1.9.14.md) | 0.3.6 同步 Community 1.9.14 的适配、验证与候选状态 |
| [current/0.3.7-selfcheck-runner-fix.md](current/0.3.7-selfcheck-runner-fix.md) | 0.3.7 修复环境自检 `run is not defined` 的记录 |
| [current/0.3.8-upstream-1.9.16.md](current/0.3.8-upstream-1.9.16.md) | 0.3.8 同步 Community 1.9.16 的适配、验证与候选状态 |
| [current/0.3.9-upstream-1.9.17.md](current/0.3.9-upstream-1.9.17.md) | 0.3.9 同步 Community 1.9.17 的适配、验证与候选状态 |
| [current/0.3.10-upstream-1.9.18.md](current/0.3.10-upstream-1.9.18.md) | 0.3.10 同步 Community 1.9.18 的适配、验证与候选状态 |
| [adr/0001-runtime-policy.md](adr/0001-runtime-policy.md) | 运行策略层与统一状态页 ADR |
| [adr/0002-traceability.md](adr/0002-traceability.md) | 文档、兼容脚本与旧测试去向的留痕 ADR |
| [generated/capabilities.md](generated/capabilities.md) | 能力矩阵（生成物） |
| [generated/tests.md](generated/tests.md) | 新测试清单（生成物） |
| [generated/legacy-migration.md](generated/legacy-migration.md) | 86 个旧测试的迁移/退役清单（生成物） |
| [generated/upstream.md](generated/upstream.md) | 上游锁（生成物） |
| [history/README.md](history/README.md) | 本机历史归档说明；快照本身不入仓库 |

规则：当前事实只写在 `current/`；生成物只由 `scripts/gen-docs.mjs` 写入 `generated/`；决策只追加到 `adr/`；历史快照冻结在本机 `history/`，不参与当前文档门禁。
