# ADR：0.3.0 文档、兼容脚本与旧测试去向的留痕

- 日期：2026-12-31
- 状态：已采纳
- 基线：0.2.5 / `0dabe8e`
- 关联：[0001-runtime-policy.md](0001-runtime-policy.md)

## 1. 背景

0.3.0 第一切片提交后仍有三处不可恢复的留痕缺口：

- `docs/current`、`docs/adr`、`docs/generated` 被 `/docs/` 整体忽略，当前事实与 ADR 只存在于本机；
- `test/verify.mjs --compat` 依赖的 6 个旧回归脚本被 `/scripts/test-*.mjs` 忽略，换机器或清理目录后验收无法复现；
- 86 个旧测试没有逐项去向，无法判断哪些是兼容保留、哪些应迁移、哪些已退役。

## 2. 决策

1. **当前文档入版本控制**：`.gitignore` 放开 `docs/README.md`、`docs/current/`、`docs/adr/`、`docs/generated/`、`docs/history/README.md`；`docs/history/` 下的历史快照继续忽略，只在本机归档。
2. **兼容脚本入版本控制**：6 个 `compat-retained` 旧测试从 `.gitignore` 例外放行，随仓库提交；其余 80 个旧脚本仍是本机迁移来源，不作为 0.3.0 门槛。
3. **旧测试去向唯一清单**：`test/legacy-migration.json` 记录 86 个旧测试的 `file / source / domain / disposition / target / reason`。
   - `compat-retained`：6 个，`test/verify.mjs --compat` 直接从该清单读取；
   - `migrate`：74 个，登记目标测试层/领域文件；
   - `retire`：6 个，登记替代入口或退役理由。
4. **清单受校验**：`test/legacy-migration.mjs` 校验基线总数 86、处置枚举、计数、兼容文件存在、磁盘旧测试是否漏列；`test/contract/legacy-migration.test.mjs` 把校验纳入新测试。
5. **旧 verify 只作本机归档**：`.upstream-backup/legacy-verify-0.2.5.mjs` 不入仓库，其 SHA-256 记录在 `legacy-migration.json`；0.3.0 验收不依赖它。
6. **生成页留痕**：`docs/generated/legacy-migration.md` 由 `scripts/gen-docs.mjs` 从清单生成，禁止手改。

## 3. 后果

- 正面：当前架构/测试/上游流程与 86 个旧测试去向都在 git 中可追踪；新模型接手只需读 `docs/current/0.3.0-progress.md`、ADR 与 `legacy-migration.json`。
- 代价：6 个兼容脚本随仓库保留一段时间；74 个待迁移旧脚本仍需在本机完成迁移后才能从旧工具链移除。
- 约束：不得通过删除 `legacy-migration.json` 条目来让校验变绿；迁移或退役必须先更新清单、目标测试和生成页。
