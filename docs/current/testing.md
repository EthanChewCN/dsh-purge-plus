# 当前测试体系

- 测试入口：`node test/run.mjs`；总验收入口：`node test/verify.mjs`，使用 Node 26 自带 `node:test` + `node:assert/strict`。
- 分层：`test/contract`（8 文件）、`test/integration`（7 个包装文件 + 73 个 `test/legacy/` 行为夹具）；`test/unit`、`test/host` 为后续目标。
- 新测试清单：`test/manifest.json`；新增/移动测试后运行 `node test/run.mjs --update-manifest`，否则 manifest 校验失败。
- 当前 `node test/run.mjs`：**15 个测试文件 / 116 个 node:test 用例**（8 个 contract 文件 44 用例 + 7 个 integration 包装文件 72 用例）；其中 `test/contract/op-contract.test.mjs` 是迁移台账里的 contract 目标。
- 旧 86 个 `test-*.mjs` 的去向记录在 `test/legacy-migration.json`：**73 个 `migrate`、6 个 `compat-retained`、7 个 `retire`、0 个 `planned`**；由 `node test/legacy-migration.mjs` 校验，生成页见 [generated/legacy-migration.md](../generated/legacy-migration.md)。
- 73 个迁移夹具位于 `test/legacy/`，由 `test/integration/*.test.mjs` 与 `test/contract/op-contract.test.mjs` 通过 `node:test` 逐条执行；6 个 `compat-retained` 脚本仍留在 `scripts/`，由 `node test/verify.mjs --compat` 从台账读取；7 个 retire 脚本已删除。`legacy-runner` 解析每个夹具末尾的 `N 通过 / M 失败`，要求 `N > 0` 且 `M === 0`；零通过的环境跳过不再算绿。
- `test/run.mjs` 除 manifest 外还读取 `node --test` 的 JUnit 报告，要求每个登记文件至少有一个真实 `testcase`（不是 `node:test` 为零用例文件生成的同名占位项）；源码里写 `// test(` 不再能绕过。
- **已退役的旧门禁与边界**：`assertion-baseline.json`、`assertion-intent-baseline.json`、`mutations.json`、`verify-groups.mjs`、`test-assertion-*`、`test-mutation-coverage` 等旧断言强度/变异覆盖元门禁已删除。当前门禁保证 manifest、真实用例数、退出码、73 个 legacy 夹具正数断言与 6 个兼容回归；它**不再**检测“有人削减 legacy 夹具断言条数但不删脚本”这类静默弱化，断言强度变化需靠代码审查发现。这是有意的清理取舍，不是仍被自动守护的承诺。
- 旧 4470 行 `verify.mjs` 仅在本机归档为 `.upstream-backup/legacy-verify-0.2.5.mjs`（摘要记录在 `legacy-migration.json`），不再作为 0.3.0 主门槛；`scripts/verify.mjs` 只是 `test/verify.mjs` 的兼容转发。
- 总验收阶段：manifest → legacy-inventory → 构建 → 分层测试（116 用例）→ 生成文档 → 上游锁 → 包形状；`--compat` 追加精选兼容回归（Safe3 125、Community 1912 223、其余 4 个 1.9.x 回归 200，共 548 条）。`--full` 等价于带 `--compat`；`--release` 追加发行说明、strict tracked 与克隆重建；`--no-build` 要求已有 `dist/build/package`，否则明确失败。

详见 [test/README.md](../../test/README.md) 与 [generated/tests.md](../generated/tests.md)。
