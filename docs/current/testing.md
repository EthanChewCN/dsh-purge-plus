# 当前测试体系

- 测试入口：`node test/run.mjs`；总验收入口：`node test/verify.mjs`，使用 Node 26 自带 `node:test` + `node:assert/strict`。
- 分层：`test/unit`、`test/contract`、`test/integration`、`test/host`。
- 新测试清单：`test/manifest.json`；新增/移动测试后运行 `node test/run.mjs --update-manifest`，否则 manifest 校验失败。
- 当前已迁移：`test/contract/runtime-policy.test.mjs`、`test/contract/upstream.test.mjs`、`test/contract/legacy-migration.test.mjs`。
- 旧 86 个 `scripts/test-*.mjs` 的去向记录在 `test/legacy-migration.json`：74 个 `migrate`、6 个 `compat-retained`、6 个 `retire`；由 `node test/legacy-migration.mjs` 校验，生成页见 [generated/legacy-migration.md](../generated/legacy-migration.md)。
- 6 个 `compat-retained` 脚本随仓库留痕；`node test/verify.mjs --compat` 从 `legacy-migration.json` 读取它们，不再依赖旧 `verify` 组号。其余 80 个旧脚本仍是本机旧工具链，只作为迁移来源，不是 0.3.0 门槛。
- 旧 4470 行 `verify.mjs` 仅在本机归档为 `.upstream-backup/legacy-verify-0.2.5.mjs`（摘要记录在 `legacy-migration.json`），不再作为 0.3.0 主门槛；`scripts/verify.mjs` 只是 `test/verify.mjs` 的兼容转发。
- 总验收阶段：manifest → legacy-inventory → 分层测试 → 构建 → 生成文档 → 上游锁 → 包形状；`--compat` 追加精选兼容回归（Safe3 105、Community 1912 及 4 个 1.9.x 回归）。

详见 [test/README.md](../../test/README.md) 与 [generated/tests.md](../generated/tests.md)。
