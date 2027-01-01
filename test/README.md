# 测试分层（0.3.2）

测试入口是 `node test/run.mjs`，总验收入口是 `node test/verify.mjs`，基于 Node 26 自带 `node:test` 与 `node:assert/strict`。旧的 4470 行 `verify.mjs` 已归档到 `.upstream-backup/legacy-verify-0.2.5.mjs`，不再作为当前门槛；`scripts/verify.mjs` 只是新入口的兼容转发。测试读取 `dist/build/package`，因此 `verify.mjs` 先构建再跑测试；单独运行 `test/run.mjs` 需要已有构建产物。

## 目录

| 目录 | 职责 | 例子 |
|---|---|---|
| `test/unit` | 纯函数、决策逻辑、边界条件 | 思考档位只降不升 |
| `test/contract` | 对外契约：能力 registry、路由、设置读写、互斥/依赖 | `runtime-policy.test.mjs` |
| `test/integration` | 临时 home + 文件写入 + 多面板/路由联动；旧行为夹具的 `node:test` 包装 | `redteam-core.test.mjs` |
| `test/host` | 真实 Web/Desktop 宿主验证，不进入快速测试 | 后续迁移 |

## 规则

1. 测试断言行为或契约，不靠源码字符串存在性计数。
2. 每个 registry 能力至少有一条默认值、一条写入/读回、一条互斥或依赖测试。
3. 测试文件必须在 `test/manifest.json` 中登记；新增/移动测试后运行 `node test/run.mjs --update-manifest`。
4. 删除测试必须显式改 manifest，不能静默消失。
5. 关键守卫（拒答引擎互斥、resampleMax、只降不升、auto-file 失败形态、auto-rollback 截断）必须有会红的测试。
6. 总验收不统计“断言数量”，只检查：manifest、分层测试、构建、生成文档、上游锁、包形状；`--compat` 额外跑精选兼容回归。`test/run.mjs` 会读取 JUnit 报告，要求 manifest 中每个文件至少有一个真实 `testcase`（只有注释/空壳文件即使 `node:test` 报绿也会失败）；`legacy-runner` 要求每个旧夹具输出正数通过且 0 失败。旧 assertion/mutation/proof/scope/verify-groups 元门禁已退役，不再对 legacy 夹具断言数做棘轮；该边界已记录在 `docs/current/testing.md`。
7. 旧 0.2.5 的 86 个 `test-*.mjs` 去向记录在 `test/legacy-migration.json`：73 个 `migrate`、6 个 `compat-retained`、7 个 `retire`，`planned` 为 0。73 个行为夹具位于 `test/legacy/`，由 `test/integration/*.test.mjs` 与 `test/contract/op-contract.test.mjs` 通过 `node:test` 逐条执行；修改处置必须同时更新 JSON、目标测试和 `docs/generated/legacy-migration.md`。

## 命令

```sh
node test/run.mjs                     # manifest 校验 + 全部新测试
node test/run.mjs --check-manifest
node test/run.mjs --update-manifest
node test/legacy-migration.mjs        # 校验 86 个旧测试去向清单
node test/verify.mjs                  # 新总验收：manifest + tests + build + docs + upstream + package
node test/verify.mjs --compat         # 再加精选兼容回归
node test/verify.mjs --no-build       # 跳过构建，快速验当前产物
```
